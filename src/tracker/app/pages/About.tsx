import { AboutWorkbench } from '../../about-workbench';
import { useEffect, useState } from 'react';
import { fmtDate, todayISO } from '../domain/dates';
import type { UpdateNote } from '../domain/types';
import { store, useData } from '../state/store';
import { toast } from '../state/ui';
import { IconEdit, IconPlus, IconTrash } from '../ui/icons';
import { Button, EmptyState, Field, IconButton, Modal, cx } from '../ui/primitives';
import { DateInput } from '../ui/ProposalDrawer';

/** Newest first; notes on the same day keep the order they were added (latest on top). */
const sortNotes = (notes: UpdateNote[]) => [...notes].sort((a, b) => b.date.localeCompare(a.date));

export const currentVersion = (notes: UpdateNote[]) => sortNotes(notes)[0]?.version ?? '';

export function About() {
  const notes = sortNotes(useData((d) => d.settings.updateNotes));
  const [editor, setEditor] = useState<{ note: UpdateNote | null } | null>(null);
  const remove = (n: UpdateNote) => {
    const gone = store.removeUpdateNote(n.id);
    if (gone) toast(`${n.version} note removed`, { action: { label: 'Undo', run: () => store.restoreUpdateNote(gone) } });
  };
  return (
    <div className="page page-about">
      <div className="page-head">
        <h1>About</h1>
        {notes[0] && <span className="version-pill">{notes[0].version}</span>}
      </div>
      <div className="about-layout">
        <section className="panel about-info" aria-labelledby="about-what">
          <AboutWorkbench />
        </section>

        <section className="panel about-notes" aria-labelledby="about-updates">
          <div className="section-row">
            <h2 id="about-updates">Update notes</h2>
            <Button variant="primary" size="sm" icon={<IconPlus size={16} />} onClick={() => setEditor({ note: null })}>
              Add note
            </Button>
          </div>
          {notes.length ? (
            <ol className="note-log">
              {notes.map((n) => (
                <li key={n.id} className="note-entry">
                  <div className="note-entry-head">
                    <span className="version-pill">{n.version}</span>
                    <span className="muted small">
                      {fmtDate(n.date, true)}
                      {n.author && ` · ${n.author}`}
                    </span>
                    <span className="note-entry-actions">
                      <IconButton className="icon-btn-sm" label={`Edit ${n.version} note`} onClick={() => setEditor({ note: n })}>
                        <IconEdit size={15} />
                      </IconButton>
                      <IconButton className="icon-btn-sm" label={`Remove ${n.version} note`} onClick={() => remove(n)}>
                        <IconTrash size={15} />
                      </IconButton>
                    </span>
                  </div>
                  {n.title && <h3>{n.title}</h3>}
                  <NoteBody text={n.body} />
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title="No update notes yet">Add one when something changes.</EmptyState>
          )}
        </section>
      </div>
      <NoteModal open={!!editor} note={editor?.note ?? null} onClose={() => setEditor(null)} />
    </div>
  );
}

/** Plain text with simple bullets: consecutive lines starting with "-", "*" or "•" form a list. */
function NoteBody({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^[-*•]\s+/.test(line);
    const last = blocks[blocks.length - 1];
    if (bullet && last?.list) last.lines.push(line.replace(/^[-*•]\s+/, ''));
    else blocks.push({ list: bullet, lines: [bullet ? line.replace(/^[-*•]\s+/, '') : line] });
  }
  return (
    <div className="prose note-body">
      {blocks.map((b, i) =>
        b.list ? (
          <ul key={i}>
            {b.lines.map((l, j) => (
              <li key={j}>{l}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{b.lines[0]}</p>
        ),
      )}
    </div>
  );
}

function NoteModal({ open, note, onClose }: { open: boolean; note: UpdateNote | null; onClose: () => void }) {
  const [version, setVersion] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setVersion(note?.version ?? '');
    setDate(note?.date ?? todayISO());
    setTitle(note?.title ?? '');
    setBody(note?.body ?? '');
    setTried(false);
  }, [open, note]);
  const save = () => {
    setTried(true);
    if (!version.trim() || !body.trim() || !date) return;
    store.saveUpdateNote({ id: note?.id, version, date, title, body });
    toast(note ? 'Note updated' : 'Note added', { tone: 'success' });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={note ? 'Edit update note' : 'Add update note'}
      footer={
        <>
          {tried && (!version.trim() || !body.trim() || !date) && <span className="err small foot-hint">Version, date and notes are required.</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {note ? 'Save' : 'Add note'}
          </Button>
        </>
      }
    >
      <div className="stack-lg">
        <div className="form-grid">
          <Field label="Version" required>
            <input className={cx('input', tried && !version.trim() && 'is-invalid')} data-autofocus value={version} maxLength={20} placeholder="e.g. v0.2" onChange={(e) => setVersion(e.target.value)} />
          </Field>
          <Field label="Date" required>
            <DateInput value={date} label="Date" onChange={setDate} />
          </Field>
        </div>
        <Field label="Title" hint="Optional">
          <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Notes" required hint="Start a line with - to make a bullet.">
          <textarea className={cx('input', tried && !body.trim() && 'is-invalid')} rows={8} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
