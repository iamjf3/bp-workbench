"use client";

import { useState, type FormEvent } from "react";
import { VIEWS, type Person, type TeamRole } from "@/shared/contracts";
import type { PageProps } from "./workbench";
import { PageHeading } from "./workspace-pages";
import { Switch } from "./motion";
import { Badge, Dialog, Field, FormShell, Icon, values } from "./ui";

type Editing =
  | { kind: "person"; person?: Person }
  | { kind: "teamRole"; teamRole?: TeamRole }
  | null;

/**
 * Managers keep the team list here: who is on it, their team role (which picks their view) and
 * their access (Analyst or Manager). The same rows can be changed directly in the database.
 */
export function PeoplePage({ data, act }: PageProps) {
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const roleName = (id: string) => data.teamRoles.find((role) => role.id === id)?.name ?? "—";

  async function toggle(person: Person, active: boolean) {
    setBusy(person.id);
    setError("");
    try {
      await act("savePerson", {
        userId: person.id,
        name: person.name,
        email: person.email,
        role: person.role,
        teamRoleId: person.teamRoleId,
        active,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="MANAGE"
        title="People & roles"
        detail="Who is on the team, their team role (which decides the view they get) and their access. Today every team role uses the B&P view."
        actions={
          <button
            className="button primary"
            type="button"
            onClick={() => setEditing({ kind: "person" })}
          >
            <Icon name="plus" size={16} /> Add person
          </button>
        }
      />
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : null}
      <section className="panel">
        <header className="panel-header">
          <h2>Team list</h2>
          <Badge>{data.people.filter((person) => person.active).length} on the team</Badge>
        </header>
        <div className="table-scroll">
          <table className="data-table people-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Team role</th>
                <th>Access</th>
                <th>On the team</th>
                <th>
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((person) => (
                <tr key={person.id} className={person.active ? undefined : "is-muted"}>
                  <td>
                    <strong>{person.name}</strong>
                    {person.id === data.user.id ? <span className="cell-sub">You</span> : null}
                  </td>
                  <td>{person.email}</td>
                  <td>{roleName(person.teamRoleId)}</td>
                  <td>{person.role === "MANAGER" ? "Manager" : "Analyst"}</td>
                  <td>
                    <Switch
                      checked={person.active}
                      label={`${person.name} is on the team`}
                      hideLabel
                      busy={busy === person.id}
                      disabled={Boolean(busy)}
                      onChange={(value) => void toggle(person, value)}
                    />
                  </td>
                  <td>
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => setEditing({ kind: "person", person })}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <header className="panel-header">
          <h2>Team roles</h2>
          <button
            className="button secondary compact"
            type="button"
            onClick={() => setEditing({ kind: "teamRole" })}
          >
            <Icon name="plus" size={16} /> Add team role
          </button>
        </header>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Team role</th>
                <th>View</th>
                <th>People</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.teamRoles.map((role) => (
                <tr key={role.id} className={role.active ? undefined : "is-muted"}>
                  <td>
                    <strong>{role.name}</strong>
                  </td>
                  <td>{VIEWS[role.view as keyof typeof VIEWS] ?? role.view}</td>
                  <td>
                    {
                      data.people.filter((person) => person.active && person.teamRoleId === role.id)
                        .length
                    }
                  </td>
                  <td>{role.active ? "In use" : "Retired"}</td>
                  <td>
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => setEditing({ kind: "teamRole", teamRole: role })}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {editing?.kind === "person" ? (
        <PersonDialog
          person={editing.person}
          teamRoles={data.teamRoles}
          act={act}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {editing?.kind === "teamRole" ? (
        <TeamRoleDialog teamRole={editing.teamRole} act={act} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}

function useSave(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(run: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await run();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      setBusy(false);
    }
  }
  return { busy, error, save };
}

function PersonDialog({
  person,
  teamRoles,
  act,
  onClose,
}: {
  person?: Person;
  teamRoles: TeamRole[];
  act: PageProps["act"];
  onClose: () => void;
}) {
  const { busy, error, save } = useSave(onClose);
  const choices = teamRoles.filter((role) => role.active || role.id === person?.teamRoleId);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = values(event.currentTarget);
    void save(() =>
      act("savePerson", {
        ...(person ? { userId: person.id } : {}),
        name: String(input.name),
        email: String(input.email),
        role: String(input.role),
        teamRoleId: String(input.teamRoleId),
        active: person?.active ?? true,
      }),
    );
  }
  return (
    <Dialog
      title={person ? `Edit ${person.name}` : "Add person"}
      description="Single sign-on will match people by this email."
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        error={error}
        busy={busy}
        label={person ? "Save" : "Add person"}
        onSubmit={submit}
        onClose={onClose}
      >
        <Field label="Name">
          <input name="name" required maxLength={120} defaultValue={person?.name} autoFocus />
        </Field>
        <Field label="Work email">
          <input name="email" type="email" required maxLength={254} defaultValue={person?.email} />
        </Field>
        <Field label="Team role" hint="Decides which view they get.">
          <select name="teamRoleId" defaultValue={person?.teamRoleId ?? choices[0]?.id} required>
            {choices.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Access" hint="Managers approve, configure and manage people.">
          <select name="role" defaultValue={person?.role ?? "ANALYST"}>
            <option value="ANALYST">Analyst</option>
            <option value="MANAGER">Manager</option>
          </select>
        </Field>
      </FormShell>
    </Dialog>
  );
}

function TeamRoleDialog({
  teamRole,
  act,
  onClose,
}: {
  teamRole?: TeamRole;
  act: PageProps["act"];
  onClose: () => void;
}) {
  const { busy, error, save } = useSave(onClose);
  const [active, setActive] = useState(teamRole?.active ?? true);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = values(event.currentTarget);
    void save(() =>
      act("saveTeamRole", {
        ...(teamRole ? { teamRoleId: teamRole.id } : {}),
        name: String(input.name),
        view: String(input.view),
        active,
      }),
    );
  }
  return (
    <Dialog
      title={teamRole ? `Edit ${teamRole.name}` : "Add team role"}
      description="A team role is someone's function, such as B&P or program manager."
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        error={error}
        busy={busy}
        label={teamRole ? "Save" : "Add team role"}
        onSubmit={submit}
        onClose={onClose}
      >
        <Field label="Name">
          <input name="name" required maxLength={60} defaultValue={teamRole?.name} autoFocus />
        </Field>
        <Field
          label="View"
          hint="Only the B&P view exists today. Other views are added in the code."
        >
          <select name="view" defaultValue={teamRole?.view ?? "bp"}>
            {Object.entries(VIEWS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {teamRole ? (
          <Switch
            checked={active}
            onChange={setActive}
            label="In use"
            hint="Retire a team role once no one has it."
          />
        ) : null}
      </FormShell>
    </Dialog>
  );
}
