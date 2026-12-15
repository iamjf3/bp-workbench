import { store } from '../state/store';
import { toast } from '../state/ui';

/** User-facing actions that pair a store mutation with feedback and undo. */

export function toggleComplete(id: string) {
  const t = store.getTask(id);
  if (t) {
    if (t.status === 'active') {
      store.completeTask(id);
      toast(`“${t.title}” completed`, { tone: 'success', action: { label: 'Undo', run: store.undoLatest() } });
    } else {
      store.reopenTask(id);
      toast(`“${t.title}” reopened`, { action: { label: 'Undo', run: store.undoLatest() } });
    }
    return;
  }
  const p = store.get(id);
  if (!p) return;
  if (p.status === 'active') {
    store.completeProposal(id);
    toast(`${p.bpNumber} completed`, {
      tone: 'success',
      action: { label: 'Undo', run: store.undoLatest() },
    });
  } else {
    store.reopenProposal(id);
    toast(`${p.bpNumber} reopened`, { action: { label: 'Undo', run: store.undoLatest() } });
  }
}

export function undoable(message: string) {
  toast(message, { action: { label: 'Undo', run: store.undoLatest() } });
}
