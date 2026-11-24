"use client";

import type { CreatorType } from "@pawket/identity";

const labels = {
  legalName: "Họ và tên",
  dateOfBirth: "Ngày sinh",
  residentialAddress: "Địa chỉ cư trú",
  personalIdNumber: "Số căn cước công dân",
  nationality: "Mã quốc tịch",
  documentNumber: "Số giấy tờ định danh",
  businessName: "Tên hộ kinh doanh",
  businessRegistrationNumber: "Số đăng ký hộ kinh doanh hoặc mã số thuế",
  businessAddress: "Địa chỉ kinh doanh",
} as const;

export function FakeIdentityForm({ session, creatorType }: { session: string; creatorType: CreatorType }) {
  const fields: Array<keyof typeof labels> = ["legalName", "dateOfBirth", "residentialAddress"];
  if (creatorType === "foreign_individual") fields.push("nationality", "documentNumber");
  else fields.push("personalIdNumber");
  if (creatorType === "household_business") fields.push("businessName", "businessRegistrationNumber", "businessAddress");

  function prefill(form: HTMLFormElement | null) {
    if (!form) return;
    // Populate synthetic defaults in the browser, keeping form values out of the page response.
    const suffix = session.slice(-12);
    const defaults = {
      legalName: creatorType === "foreign_individual" ? "Haruka Tanaka" : "Nguyễn Văn An",
      dateOfBirth: "2000-02-29",
      residentialAddress: "Địa chỉ cư trú thử nghiệm",
      personalIdNumber: `000${BigInt(`0x${suffix}`).toString().slice(-9).padStart(9, "0")}`,
      nationality: "JP",
      documentNumber: `TEST${suffix.toUpperCase()}`,
      businessName: "Hộ kinh doanh An Studio",
      businessRegistrationNumber: `HKD-${suffix.toUpperCase()}`,
      businessAddress: "Địa chỉ kinh doanh thử nghiệm",
    };
    for (const field of fields) {
      const control = form.elements.namedItem(field);
      if (control instanceof HTMLInputElement) control.defaultValue = defaults[field];
    }
  }

  return (
    <form action="/api/v1/dev/creator-identity/fake-result" method="post" ref={prefill}>
      <input type="hidden" name="session" value={session} />
      <input type="hidden" name="creatorType" value={creatorType} />
      {fields.map((field) => (
        <label key={field}>
          {labels[field]}
          <input name={field} type={field === "dateOfBirth" ? "date" : "text"} required />
        </label>
      ))}
      <div className="button-row">
        <button name="outcome" value="passed" type="submit">Xác minh thành công</button>
        <button name="outcome" value="rejected" type="submit" className="secondary" formNoValidate>Từ chối xác minh</button>
      </div>
    </form>
  );
}
