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
});
