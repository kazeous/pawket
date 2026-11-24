import { GET as creatorIdentityStatus } from "../route";

export const runtime = "nodejs";

export function GET(request: Request) {
  return creatorIdentityStatus(request);
}
