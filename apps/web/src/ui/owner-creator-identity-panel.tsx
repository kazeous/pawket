import type { VerifiedIdentity } from "@pawket/identity";
import { creatorTypeLabels } from "./creator-identity";
import { SummaryList, type SummaryItem } from "./summary-list";

const heading = "Danh tính đã xác minh";

export type OwnerCreatorIdentityDetail = { identity: VerifiedIdentity | null };

export function OwnerCreatorIdentityPanel({ detail }: { detail?: OwnerCreatorIdentityDetail | null }) {
  const identity = detail?.identity;
  if (!identity) return null;

  const household = identity.creatorType === "household_business";
  const items: SummaryItem[] = [
    { label: "Loại đăng ký", value: creatorTypeLabels[identity.creatorType] },
    { label: household ? "Họ và tên người đại diện" : "Họ và tên", value: identity.legalName },
    { label: "Ngày sinh", value: identity.dateOfBirth },
    { label: "Địa chỉ cư trú", value: identity.residentialAddress },
  ];
  if (identity.creatorType === "foreign_individual") {
    items.push(
      { label: "Quốc tịch", value: identity.nationality },
      { label: "Số giấy tờ định danh", value: identity.documentNumber },
    );
  } else {
    items.push({ label: "Số căn cước công dân", value: identity.personalIdNumber });
  }
  if (household) {
    items.push(
      { label: "Tên hộ kinh doanh", value: identity.businessName },
      { label: "Số đăng ký hộ kinh doanh hoặc mã số thuế", value: identity.businessRegistrationNumber },
      { label: "Địa chỉ kinh doanh", value: identity.businessAddress },
    );
  }

  return <section className="stack compact" aria-label={heading}><h3>{heading}</h3><SummaryList items={items} /></section>;
}
