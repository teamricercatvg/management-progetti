import { BlobReader, ZipReader } from "@zip.js/zip.js";

const fileLimit = 25 * 1024 * 1024;
const archiveLimit = 100 * 1024 * 1024;

export async function* extractReportZip(archive: File): AsyncGenerator<File> {
  if (archive.size > archiveLimit) throw new Error("Lo ZIP supera 100 MiB.");
  const reader = new ZipReader(new BlobReader(archive), { useWebWorkers: false });
  let count = 0;
  let total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const parts = entry.filename.split(/[\\/]/);
      const name = parts.at(-1) ?? "";
      if (entry.directory || entry.symlink || parts.includes("__MACOSX") || name === ".DS_Store" || name.startsWith("._")) continue;
      if (entry.encrypted) throw new Error("Seleziona uno ZIP senza password.");
      if (++count > 200 || total + entry.uncompressedSize > archiveLimit) throw new Error("Uno ZIP può contenere fino a 200 allegati e 100 MiB decompressi.");
      if (!entry.uncompressedSize || entry.uncompressedSize > fileLimit) throw new Error(name + " deve essere compreso tra 1 byte e 25 MiB.");
      let size = 0;
      const blocks: ArrayBuffer[] = [];
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.length;
          if (size > entry.uncompressedSize) throw new Error("Dimensione del file ZIP incoerente.");
          blocks.push(new Uint8Array(chunk).buffer);
        },
      }), { checkSignature: true });
      if (size !== entry.uncompressedSize) throw new Error("Archivio ZIP incompleto.");
      total += size;
      yield new File(blocks, name);
    }
    if (!count) throw new Error("Lo ZIP non contiene file da allegare.");
  } finally {
    await reader.close();
  }
}
