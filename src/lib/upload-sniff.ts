export type SniffedUpload = { mime: string; ext: string };

const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"];

/** Detects the real file type from its bytes; browser-supplied MIME types and file names are not trusted. */
export function sniffUpload(buf: Buffer): SniffedUpload | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (buf.length >= 12 && buf.subarray(4, 8).toString("latin1") === "ftyp" && HEIC_BRANDS.includes(buf.subarray(8, 12).toString("latin1"))) return { mime: "image/heic", ext: "heic" };
  return null;
}

const OFFICE: Record<string, { zip: boolean; mime: string }> = {
  docx: { zip: true, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { zip: true, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  pptx: { zip: true, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  doc: { zip: false, mime: "application/msword" },
  xls: { zip: false, mime: "application/vnd.ms-excel" },
  ppt: { zip: false, mime: "application/vnd.ms-powerpoint" },
};

/** Images and PDF as in sniffUpload, plus Word/Excel/PowerPoint when the bytes match the file's extension
 *  (OOXML is a ZIP container, legacy Office an OLE container). Such files are only ever served as downloads. */
export function sniffDocUpload(buf: Buffer, fileName: string): SniffedUpload | null {
  const base = sniffUpload(buf);
  if (base) return base;
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  const o = OFFICE[ext];
  if (!o) return null;
  const zip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const ole = buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  return (o.zip ? zip : ole) ? { mime: o.mime, ext } : null;
}
