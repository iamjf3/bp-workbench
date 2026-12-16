import { describe, expect, it } from "vitest";
import { centsText, packagingTotal } from "@/domain/packaging";

describe("packaging price", () => {
  it("multiplies exactly and adds the setup charge", () => {
    expect(packagingTotal("10", "3.25", "40")).toBe("72.50");
    expect(packagingTotal("3", "0.333333", "0")).toBe("1.00");
    expect(packagingTotal("1000000000", "1234567.123456", "99.99")).toBe("1234567123456099.99");
    expect(packagingTotal("1", "0.004999", "0")).toBe("0.00");
    expect(packagingTotal("1", "0.005", "0")).toBe("0.01");
  });
  it("formats cents", () => {
    expect(centsText(12345n)).toBe("123.45");
    expect(centsText(5n)).toBe("0.05");
    expect(centsText(-5n)).toBe("-0.05");
  });
});
