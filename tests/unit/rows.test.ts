import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { asModel, decimalFields, idLiteral } from "@/server/rows";

describe("plain SQL rows", () => {
  it("knows every decimal field in the schema", () => {
    const fromSchema = Object.fromEntries(
      Prisma.dmmf.datamodel.models
        .map((model) => [
          model.name,
          model.fields.filter((field) => field.type === "Decimal").map((field) => field.name),
        ])
        .filter(([, fields]) => fields.length),
    );
    expect(decimalFields).toEqual(fromSchema);
  });

  it("turns decimal text into Prisma decimals and leaves nulls alone", () => {
    const [row] = asModel<{ quantity: Prisma.Decimal; proposalAmount: null }>("Bom", [
      { quantity: "12.5000", proposalAmount: null },
    ]);
    expect(row.quantity).toBeInstanceOf(Prisma.Decimal);
    expect(row.quantity.toString()).toBe("12.5");
    expect(row.proposalAmount).toBeNull();
  });

  it("refuses ids that could change the SQL", () => {
    expect(idLiteral("cmxqovzx30000kpdmdjzxhd5g")).toBe("'cmxqovzx30000kpdmdjzxhd5g'");
    expect(() => idLiteral("x' OR '1'='1")).toThrow();
  });
});
