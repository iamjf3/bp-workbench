/** What the tracker is here, and where its information comes from. */
export function AboutWorkbench() {
  return (
    <>
      <h2 id="about-what">Proposal tracker</h2>
      <div className="prose">
        <p>
          The tracker and the workbench share one record for each proposal. The number, type, owner,
          dates, part number and status are entered once and appear in both places.
        </p>
      </div>
      <h3>Filled in for you</h3>
      <div className="prose about-workbench">
        <ul>
          <li>Line items, commodity groups, range BOMs and the part number come from the BOMs.</li>
          <li>The card completes when its last BOM is reviewed and completed.</li>
          <li>Recording an agreement price adds the LTA, or adds the part to an existing one.</li>
        </ul>
      </div>
      <h3>Who can change what</h3>
      <div className="prose">
        <p>
          The owner, collaborators and managers can change a proposal. Anyone can add notes or claim
          unassigned work. Managers reassign work and change shared settings. Every change is
          recorded with the name of the person signed in.
        </p>
      </div>
    </>
  );
}
