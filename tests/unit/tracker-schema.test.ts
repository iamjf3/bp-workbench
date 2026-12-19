import { describe, expect, it } from "vitest";
import { recordSchemas } from "../../src/server/tracker/schema";

const round = {
  isRefresh: false,
  kickoffDate: "2099-01-02",
  planningStartDate: null,
  dueDate: "2099-02-01",
  completedDate: "2099-01-30",
  completedBy: "person-1",
  collaboratorIds: [],
  partNumber: "PN-1",
  complexitySnapshot: null,
  firstPass: { status: "accurate" },
  deliveryException: null,
  archivedAt: "2099-01-30T12:00:00.000Z",
};
const rounds = recordSchemas.proposals.shape.rounds;

describe("tracker records the server accepts", () => {
  it("keeps the score inputs an archived round carries", () => {
    const complexity = {
      lineItemCount: 12,
      commodityGroupCount: 3,
      scores: { lineItems: 3, commodity: 2, supplier: 4, obsolescence: null, otherEng: null },
      rangeBoms: null,
    };
    expect(rounds.parse([{ ...round, complexity }])[0]?.complexity).toEqual(complexity);
  });

  it("still accepts rounds archived before inputs were kept", () => {
    expect(rounds.parse([round])[0]).not.toHaveProperty("complexity");
  });

  it("keeps a price agreement's program and hand-set LTA flag", () => {
    const agreement = recordSchemas.agreements.parse({
      id: "lta-1",
      supplier: "Synthetic Supplier",
      partNumbers: ["PN-1"],
      owner: { employeeId: "person-1", name: "Person One" },
      collaborators: [],
      signedDate: "2099-01-15",
      expiresDate: "2099-09-30",
      lta: true,
      program: "Atlas",
      fileRef: "",
      notes: "",
      createdAt: "2099-01-15T12:00:00.000Z",
      updatedAt: "2099-01-15T12:00:00.000Z",
      createdBy: "Person One",
      source: "user",
    });
    expect(agreement).toMatchObject({ lta: true, program: "Atlas" });
  });

  it("checks alternate sources", () => {
    const source = {
      id: "src-1",
      partNumber: "PN-1",
      supplier: "Synthetic Supplier",
      addedDate: "2099-01-15",
      addedBy: "Person One",
      notes: "",
      createdAt: "2099-01-15T12:00:00.000Z",
      updatedAt: "2099-01-15T12:00:00.000Z",
      source: "user",
    };
    expect(recordSchemas.sources.parse(source)).toMatchObject({ partNumber: "PN-1" });
    expect(() => recordSchemas.sources.parse({ ...source, supplier: " " })).toThrow(
      /Add the supplier/,
    );
    expect(() => recordSchemas.sources.parse({ ...source, addedDate: "2099-02-30" })).toThrow();
  });
});
