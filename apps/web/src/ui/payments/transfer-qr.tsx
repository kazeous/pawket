"use client";

import { QRCodeSVG } from "qrcode.react";

export function TransferQr({ payload, title, size, className }: Readonly<{
  payload: string;
  title: string;
  size: number;
  className?: string;
}>) {
  return (
    <QRCodeSVG
      value={payload}
      title={title}
      size={size}
      className={className}
      level="M"
      marginSize={4}
      bgColor="#FFFFFF"
      fgColor="#000000"
      role="img"
    />
  );
}
