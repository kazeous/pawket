import { describe, expect, test } from "vitest";

import {
  ownerActionMessage,
  reconciliationNotice,
} from "../src/app/admin/creator-applications/owner-feedback";

describe("owner acceptance feedback", () => {
  test("distinguishes matched reconciliation from an unmatched audit record", () => {
    expect(reconciliationNotice({ reconciliation: { kind: "matched" } })).toEqual({
      tone: "success",
      text: "Đã đối soát khớp và tạo nghĩa vụ hoàn trả. Danh sách hoàn trả đã được làm mới.",
    });
    expect(
      reconciliationNotice({
        reconciliation: { kind: "unmatched", reason: "source_mismatch" },
      }),
    ).toEqual({
      tone: "warning",
      text: "Giao dịch được ghi nhận là chưa khớp: tài khoản nguồn không khớp. Chưa tạo nghĩa vụ hoàn trả.",
    });
    expect(() => reconciliationNotice({ reconciliation: { kind: "unknown" } })).toThrow(
      "Reconciliation response is invalid",
    );
  });

  test("says when a re-entered bank transaction was already recorded instead of claiming a new record", () => {
    expect(reconciliationNotice({ reconciliation: { kind: "matched", existing: true } })).toEqual({
      tone: "success",
      text: "Giao dịch ngân hàng này đã được đối soát khớp trước đó. Không tạo thêm nghĩa vụ hoàn trả.",
    });
    expect(reconciliationNotice({ reconciliation: { kind: "unmatched", reason: "amount_mismatch", existing: true } })).toEqual({
      tone: "warning",
      text: "Giao dịch ngân hàng này đã được ghi nhận là chưa khớp trước đó: số tiền không khớp. Không ghi thêm bản ghi mới.",
    });
    expect(ownerActionMessage("BANK_TRANSACTION_CONFLICT")).toBe(
      "Mã giao dịch ngân hàng này đã được ghi nhận với thông tin khác. Hãy kiểm tra lại mã giao dịch và các chi tiết; chưa có gì được ghi thêm.",
    );
  });

  test("surfaces approval guards and safely bounds unknown owner codes", () => {
    expect(ownerActionMessage("REFUND_OBLIGATION_MISSING")).toBe(
      "Chưa có nghĩa vụ hoàn trả gắn đúng bằng chứng xác minh.",
    );
    expect(ownerActionMessage("NEW_SAFE_CODE")).toBe(
      "Chưa thể hoàn tất thao tác owner (mã NEW_SAFE_CODE).",
    );
    expect(ownerActionMessage("unsafe detail")).toBe("Chưa thể hoàn tất thao tác owner.");
  });

  test("tells the owner that a sender-name mismatch needs a refund", () => {
    expect(reconciliationNotice({ reconciliation: { kind: "unmatched", reason: "sender_name_mismatch" } })).toEqual({
      tone: "warning",
      text: "Tên người gửi không khớp với danh tính đã xác minh. Giao dịch được ghi là chưa khớp và cần hoàn trả.",
    });
  });
});
