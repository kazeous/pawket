import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { describe, expect, it } from "vitest";

import { TransferQr } from "@/ui/payments/transfer-qr";

describe("TransferQr", () => {
  const svg = renderToStaticMarkup(<TransferQr payload="00020101021238" title="Mã thử nghiệm" size={224} />);

  it("is black on white regardless of the page theme", () => {
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).toContain('fill="#000000"');
  });

  it("keeps a four-module quiet zone", () => {
    const bare = renderToStaticMarkup(createElement(QRCodeSVG, { value: "00020101021238", level: "M", marginSize: 0 }));
    const side = (markup: string) => Number(/viewBox="0 0 (\d+) \d+"/u.exec(markup)![1]);
    expect(side(svg)).toBe(side(bare) + 8);
  });

  it("carries its title and no external reference", () => {
    expect(svg).toContain("<title>Mã thử nghiệm</title>");
    expect(svg).not.toMatch(/<(?:image|script|foreignObject)\b|\b(?:href|src)=/u);
  });
});
