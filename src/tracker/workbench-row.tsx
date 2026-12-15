import { IconExternal, IconLink } from "./app/ui/icons";
import { useWorkbench } from "./bridge/workbench";

const STATUS = {
  DRAFT: "Not started",
  SOURCING: "Sourcing",
  IN_REVIEW: "In review",
  COMPLETE: "Complete",
};

/** Top of a proposal's drawer: the same proposal's contract, customer and BOM work. */
export function WorkbenchRow({ proposalId }: { proposalId: string }) {
  const workbench = useWorkbench();
  const proposal = workbench?.data.proposals.find((value) => value.id === proposalId);
  // A card added a moment ago reaches the workspace with its next update.
  if (!workbench || !proposal) return null;
  const boms = workbench.data.boms.filter((bom) => bom.proposalId === proposalId);
  const contract = workbench.data.contracts.find((value) => value.id === proposal.contractId);
  const priced = boms.length
    ? Math.round(boms.reduce((sum, bom) => sum + bom.completion, 0) / boms.length)
    : 0;
  const canEdit =
    workbench.data.user.role === "MANAGER" || proposal.ownerId === workbench.data.user.id;
  const facts = [
    proposal.customer,
    contract && `Contract ${contract.number}`,
    boms.length
      ? `${boms.length} BOM${boms.length === 1 ? "" : "s"}, ${priced}% priced · ${STATUS[proposal.status]}`
      : "No BOMs yet",
  ].filter(Boolean);
  return (
    <div className="workbench-link">
      <div className="workbench-link-row">
        <IconLink size={15} />
        <span className="workbench-link-text">
          {proposal.name ? <b>{proposal.name} · </b> : null}
          <span className="muted">{facts.join(" · ")}</span>
        </span>
        <button
          type="button"
          className="link-btn"
          onClick={() => workbench.openProposal(proposalId)}
        >
          Open BOM work <IconExternal size={13} />
        </button>
      </div>
      {proposal.missing.length ? (
        <div className="workbench-link-row is-note">
          <span className="workbench-link-text">Still needed: {proposal.missing.join(", ")}.</span>
          {canEdit ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => workbench.editProposal(proposalId)}
            >
              Add details
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
