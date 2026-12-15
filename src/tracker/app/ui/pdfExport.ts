/**
 * Analytics → PDF. Lays the current analytics view out at a fixed desktop width, captures each
 * section (KPI strip, chart rows, panels) as an image, and paginates them onto landscape Letter
 * pages with a header (title, period, filters, timestamp), the demonstration disclaimer and page
 * numbers. Sections are never split unless one is taller than a whole page.
 *
 * The libraries are loaded on demand, so they add nothing to the initial page load.
 */

const CAPTURE_WIDTH = 1200; // CSS px the view is laid out at while capturing
const PAGE = { w: 792, h: 612 }; // US Letter landscape, points
const MARGIN = 30;
const HEADER_H = 54;
const FOOTER_H = 22;
const GAP = 10;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Elements that must never be split across pages. */
const ATOMIC = 'svg, canvas, img, tr, li, p, h2, h3, button, .multiple, .kpi, .legend, .panel-head, .donut-row, .chart-wrap, .seg, .segmented';

/**
 * Where a section taller than one page may be cut: positions (CSS px from the section's top)
 * that do not pass through any chart, table row, heading or small-multiple. Candidates are the
 * bottom edges of the section's descendants, so cuts land in the gaps between them.
 */
function safeBreaks(block: HTMLElement): { candidates: number[]; atoms: [number, number][] } {
  const top = block.getBoundingClientRect().top;
  const atoms: [number, number][] = [];
  const cands = new Set<number>();
  for (const el of Array.from(block.querySelectorAll<HTMLElement | SVGElement>('*'))) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const a = r.top - top;
    const b = r.bottom - top;
    cands.add(Math.ceil(b));
    if (el.matches(ATOMIC)) atoms.push([a, b]);
  }
  return { candidates: [...cands].sort((x, y) => x - y), atoms };
}

function pickBreak(start: number, pagePx: number, total: number, info: ReturnType<typeof safeBreaks>): number {
  const limit = start + pagePx;
  if (limit >= total) return total;
  const crosses = (y: number) => info.atoms.some(([a, b]) => a < y - 1 && b > y + 1);
  for (let i = info.candidates.length - 1; i >= 0; i--) {
    const y = info.candidates[i];
    if (y > limit) continue;
    if (y < start + pagePx * 0.25) break; // would waste most of the page
    if (!crosses(y)) return y;
  }
  return limit; // nothing safe (a single element taller than a page): hard cut
}

export interface PdfOptions {
  root: HTMLElement;
  title: string;
  subtitle: string;
  filename: string;
  logoUrl?: string;
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function exportAnalyticsPdf({ root, title, subtitle, filename, logoUrl }: PdfOptions): Promise<void> {
  const [{ jsPDF }, htmlToImage] = await Promise.all([import('jspdf'), import('html-to-image')]);

  document.body.classList.add('pdf-capture');
  const prevWidth = root.style.width;
  root.style.width = `${CAPTURE_WIDTH}px`;
  try {
    // Let charts re-measure at the capture width (they listen with ResizeObserver).
    await wait(400);

    const container = (root.querySelector(':scope > .stack-xl') as HTMLElement | null) ?? root;
    const blocks = Array.from(container.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.hasAttribute('data-pdf-skip') && el.offsetHeight > 0,
    );
    if (!blocks.length) throw new Error('Nothing to export');

    const fontEmbedCSS = await htmlToImage.getFontEmbedCSS(root);
    const capture = (el: HTMLElement) =>
      htmlToImage.toCanvas(el, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        fontEmbedCSS,
        width: el.offsetWidth,
        height: el.offsetHeight,
      });
    // Safari sometimes paints the first foreignObject capture before fonts decode: warm up once.
    await capture(blocks[0]).catch(() => undefined);

    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter', compress: true });
    const logo = logoUrl ? await loadImage(logoUrl) : null;
    const contentTop = MARGIN + HEADER_H;
    const contentBottom = PAGE.h - MARGIN - FOOTER_H;
    const contentW = PAGE.w - MARGIN * 2;
    const pageContentH = contentBottom - contentTop;
    const generated = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

    const drawHeader = () => {
      if (logo) doc.addImage(logo, 'PNG', MARGIN, MARGIN, 26, 26);
      const tx = MARGIN + (logo ? 36 : 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(21, 23, 27);
      doc.text(`Proposal Workbench  |  ${title}`, tx, MARGIN + 11);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(93, 102, 114);
      doc.text(doc.splitTextToSize(subtitle, contentW - 180) as string[], tx, MARGIN + 25);
      doc.text(`Generated ${generated}`, PAGE.w - MARGIN, MARGIN + 11, { align: 'right' });
      doc.setDrawColor(211, 17, 43);
      doc.setLineWidth(1.5);
      doc.line(MARGIN, MARGIN + HEADER_H - 12, PAGE.w - MARGIN, MARGIN + HEADER_H - 12);
    };

    let y = contentTop;
    /** y just below a heading placed at the top of the page (the next section may start there). */
    let afterHeading = -1;
    drawHeader();
    const newPage = () => {
      doc.addPage('letter', 'landscape');
      drawHeader();
      y = contentTop;
    };

    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi];
      const canvas = await capture(block);
      const scale = contentW / block.offsetWidth; // pt per CSS px
      const hPt = block.offsetHeight * scale;

      // Keep a section heading on the same page as the section it introduces.
      const isHeading = block.matches('h1, h2, h3, .section-title');
      const next = blocks[bi + 1];
      if (isHeading && next && y > contentTop) {
        const nextPt = Math.min(next.offsetHeight * scale, pageContentH);
        if (y + hPt + GAP + nextPt > contentBottom) newPage();
      }

      const startsAtTop = () => y === contentTop || y === afterHeading;
      if (hPt <= pageContentH) {
        if (y + hPt > contentBottom && y > contentTop) newPage();
        const atTop = y === contentTop;
        doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN, y, contentW, hPt);
        y += hPt + GAP;
        afterHeading = isHeading && atTop ? y : -1;
        continue;
      }
      afterHeading = afterHeading === y ? y : -1;

      // Slightly taller than the space: shrink it to fit rather than split it.
      if (!startsAtTop()) newPage();
      const avail = contentBottom - y;
      if (hPt <= avail * 1.18) {
        const w = contentW * (avail / hPt);
        doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN + (contentW - w) / 2, y, w, avail);
        y += avail + GAP;
        afterHeading = -1;
        continue;
      }

      // Much taller than a page: split it, cutting only in the gaps between charts, rows and
      // headings so nothing is sliced through.
      const info = safeBreaks(block);
      const total = block.offsetHeight;
      const canvasPerCss = canvas.height / total;
      let first = true;
      for (let start = 0; start < total - 1; ) {
        if (!first) newPage();
        first = false;
        const availPx = (contentBottom - y) / scale;
        let end = pickBreak(start, availPx, total, info);
        // Don't leave a sliver of padding or border for a page of its own.
        if (total - end < 20 && (total - start) * scale <= contentBottom - y + 10) end = total;
        const sy = Math.round(start * canvasPerCss);
        const h = Math.max(1, Math.round(end * canvasPerCss) - sy);
        const part = document.createElement('canvas');
        part.width = canvas.width;
        part.height = h;
        const ctx = part.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, part.width, h);
        ctx.drawImage(canvas, 0, sy, canvas.width, h, 0, 0, canvas.width, h);
        const hPart = (h / canvasPerCss) * scale;
        doc.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN, y, contentW, hPart);
        y += hPart + GAP;
        start = end;
      }
      afterHeading = -1;
    }

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(93, 102, 114);
      doc.text('Internal use only. Review before sharing.', MARGIN, PAGE.h - MARGIN + 4);
      doc.text(`Page ${i} of ${pages}`, PAGE.w - MARGIN, PAGE.h - MARGIN + 4, { align: 'right' });
    }

    doc.save(filename);
  } finally {
    root.style.width = prevWidth;
    document.body.classList.remove('pdf-capture');
  }
}
