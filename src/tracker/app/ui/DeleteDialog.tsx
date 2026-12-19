import { whyNotDelete } from '../../bridge/workbench';
import { store, useData } from '../state/store';
import { closeProposal, getUI, setUI, toast, useUI, type DeleteRequest } from '../state/ui';
import { IconTrash } from './icons';
import { Button, IconButton, Modal, cx } from './primitives';

/**
 * Deleting proposals, action items, price agreements and alternate sources. Every delete button opens the same confirmation, which
 * says what will go and from where, leaves out anything the person may not delete (with the
 * reason), and offers Undo afterward.
 */

export function askDelete(kind: DeleteRequest['kind'], ids: string[]) {
  if (ids.length) setUI({ deleting: { kind, ids } });
}

type Entry = { id: string; name: string; blocked: string | null };

/** The trash button on a row or card. It never opens the record it sits on. */
export function DeleteButton({ kind, id, name, className }: { kind: DeleteRequest['kind']; id: string; name: string; className?: string }) {
  return (
    <IconButton
      className={cx('icon-btn-sm delete-btn', className)}
      label={`Delete ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        askDelete(kind, [id]);
      }}
      // Cards open on Enter or Space; pressing either here deletes instead.
      onKeyDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
    >
      <IconTrash size={15} />
    </IconButton>
  );
}

function entries(request: DeleteRequest): Entry[] {
  const out: Entry[] = [];
  for (const id of request.ids) {
    if (request.kind === 'agreements') {
      const a = store.data.agreements.find((x) => x.id === id);
      if (a) out.push({ id, name: `${a.supplier} agreement`, blocked: whyNotDelete({ kind: 'agreement', value: a }) });
      continue;
    }
    if (request.kind === 'sources') {
      const s = store.data.sources.find((x) => x.id === id);
      if (s) out.push({ id, name: `${s.supplier} for ${s.partNumber}`, blocked: whyNotDelete({ kind: 'source', value: s }) });
      continue;
    }
    const p = store.get(id);
    if (p) {
      out.push({ id, name: p.bpNumber, blocked: whyNotDelete({ kind: 'proposal', value: p }) });
      continue;
    }
    const t = store.getTask(id);
    if (t) out.push({ id, name: `“${t.title}”`, blocked: whyNotDelete({ kind: 'task', value: t }) });
  }
  return out;
}

function describe(request: DeleteRequest, list: Entry[]) {
  if (request.kind === 'agreements')
    return 'It’s removed from Price agreements, LTA analytics and goal counts for everyone.';
  if (request.kind === 'sources') return 'It’s removed from Alternate sources for everyone.';
  const proposals = list.filter((e) => store.get(e.id)).length;
  const tasks = list.length - proposals;
  const parts = [];
  if (proposals) parts.push(`${proposals === 1 ? 'The proposal is' : 'Proposals are'} removed from the tracker, the action board, analytics and the workbench’s proposal pages`);
  if (tasks) parts.push(`${tasks === 1 ? 'The action item is' : 'Action items are'} removed from the action board`);
  return `${parts.join('. ')}, for everyone, with their notes and activity.`;
}

export function DeleteDialog() {
  const request = useUI((s) => s.deleting);
  // Recalculated when someone else's change arrives while this is open.
  useData((d) => d.proposals);
  useData((d) => d.tasks);
  useData((d) => d.agreements);
  useData((d) => d.sources);
  const close = () => setUI({ deleting: null });
  const list = request ? entries(request) : [];
  const allowed = list.filter((e) => !e.blocked);
  const blocked = list.filter((e) => e.blocked);
  const noun = request?.kind === 'agreements' ? 'agreement' : request?.kind === 'sources' ? 'source' : 'item';
  const title = !request ? '' : list.length === 1 ? `Delete ${list[0].name}?` : `Delete ${list.length} ${noun}s?`;

  const confirm = () => {
    if (!request) return;
    const ids = allowed.map((e) => e.id);
    close();
    if (ids.includes(getUI().drawerId ?? '')) closeProposal();
    const what = ids.length === 1 ? allowed[0].name : `${ids.length} ${noun}s`;
    if (request.kind === 'agreements') {
      const gone = store.removeAgreements(ids);
      if (gone.length) toast(`${what} deleted`, { action: { label: 'Undo', run: () => store.restoreAgreements(gone) } });
      return;
    }
    if (request.kind === 'sources') {
      const gone = store.removeSources(ids);
      if (gone.length) toast(`${what} deleted`, { action: { label: 'Undo', run: () => store.restoreSources(gone) } });
      return;
    }
    if (store.deleteItems(ids)) toast(`${what} deleted`, { action: { label: 'Undo', run: store.undoLatest() } });
  };

  return (
    <Modal
      open={!!request && list.length > 0}
      onClose={close}
      title={title}
      width={480}
      footer={
        <>
          <Button onClick={close}>{allowed.length ? 'Cancel' : 'Close'}</Button>
          {allowed.length > 0 && (
            <Button variant="danger" icon={<IconTrash size={16} />} onClick={confirm}>
              {allowed.length === list.length ? 'Delete' : `Delete ${allowed.length} of ${list.length}`}
            </Button>
          )}
        </>
      }
    >
      {request && (
        <div className="delete-dialog">
          {allowed.length > 0 && <p className="prose">{describe(request, allowed)} You can undo right afterward.</p>}
          {blocked.length > 0 && (
            <div className="delete-blocked">
              <p className="prose">
                {blocked.length === list.length
                  ? list.length === 1
                    ? 'This can’t be deleted.'
                    : 'None of these can be deleted.'
                  : `${blocked.length} of these can’t be deleted and will stay:`}
              </p>
              <ul>
                {blocked.map((e) => (
                  <li key={e.id}>
                    <b>{e.name}</b>: {e.blocked}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
