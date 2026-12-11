import { newId, type FileDto, type MediaFile } from "@conclave/contract";
import type { Queryable } from "@conclave/db";
import { ConclaveError, notFound } from "./errors";

/**
 * Files steps make (images, videos, sounds). The bytes are kept in the
 * database, next to the task, so a backup or an export holds them too and
 * deleting a workspace deletes them. People reach them at /v1/files/:id,
 * which checks that they can see the task's workspace.
 */

/** The most one file may weigh. A model that returns more fails the step rather than filling the database. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** What a step row and a run row keep about each file: everything but the bytes. */
export type FileRef = Omit<FileDto, "url">;

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/aac": "aac",
  "audio/flac": "flac",
};

export function kindOf(mimeType: string): FileDto["kind"] {
  const top = mimeType.split("/")[0];
  return top === "image" || top === "video" || top === "audio" ? top : "file";
}

/** A file's address in the API. */
export const fileUrl = (id: string) => `/v1/files/${id}`;

export function toFileDtos(refs: FileRef[] | null | undefined): FileDto[] | undefined {
  if (!refs?.length) return undefined;
  return refs.map((r) => ({ ...r, url: fileUrl(r.id) }));
}

/** Store what a step made; returns what the step row keeps. */
export async function saveFiles(
  q: Queryable,
  where: { orgId: string; workspaceId: string; runId: string; stepId: string; stepKey: string },
  files: MediaFile[],
): Promise<FileRef[]> {
  const refs: FileRef[] = [];
  for (const [i, f] of files.entries()) {
    if (f.data.byteLength > MAX_FILE_BYTES) {
      throw new ConclaveError(413, "File too large", `The model returned a ${Math.round(f.data.byteLength / 1024 / 1024)} MB file; the most a step may keep is ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    }
    const id = newId();
    const ext = EXT[f.mimeType] ?? "bin";
    const name = (f.name?.replace(/[\\/:*?"<>|]+/g, "-").trim() || `${where.stepKey}${files.length > 1 ? `-${i + 1}` : ""}.${ext}`).slice(0, 120);
    const ref: FileRef = {
      id,
      kind: kindOf(f.mimeType),
      mimeType: f.mimeType,
      name,
      bytes: f.data.byteLength,
      ...(f.width ? { width: f.width } : {}),
      ...(f.height ? { height: f.height } : {}),
      ...(f.seconds ? { seconds: f.seconds } : {}),
    };
    await q.query(
      `insert into files (id, org_id, workspace_id, run_id, step_id, kind, mime_type, name, bytes, width, height, seconds, data)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, where.orgId, where.workspaceId, where.runId, where.stepId, ref.kind, f.mimeType, name, ref.bytes, f.width ?? null, f.height ?? null, f.seconds ?? null, Buffer.from(f.data)],
    );
    refs.push(ref);
  }
  return refs;
}

/** Read files back to hand them to a later step (an image to edit). */
export async function loadFiles(q: Queryable, ids: string[]): Promise<MediaFile[]> {
  if (!ids.length) return [];
  const rows = await q.query<{ id: string; mime_type: string; name: string; width: number | null; height: number | null; data: Buffer | Uint8Array }>(
    `select id, mime_type, name, width, height, data from files where id = any($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ mimeType: r.mime_type, name: r.name, data: new Uint8Array(r.data), ...(r.width ? { width: r.width } : {}), ...(r.height ? { height: r.height } : {}) }));
}

/** One file with its bytes, for /v1/files/:id. The caller has already been checked against `workspaceId`. */
export async function readFile(q: Queryable, orgId: string, id: string): Promise<{ workspaceId: string; mimeType: string; name: string; data: Buffer }> {
  const [row] = await q.query<{ workspace_id: string; mime_type: string; name: string; data: Buffer | Uint8Array }>(
    `select workspace_id, mime_type, name, data from files where id = $1 and org_id = $2`,
    [id, orgId],
  );
  if (!row) throw notFound("File");
  return { workspaceId: row.workspace_id, mimeType: row.mime_type, name: row.name, data: Buffer.from(row.data) };
}

/** The workspace a file belongs to, for the route guard. */
export async function workspaceOfFile(q: Queryable, orgId: string, id: string): Promise<string> {
  const [row] = await q.query<{ workspace_id: string }>(`select workspace_id from files where id = $1 and org_id = $2`, [id, orgId]);
  if (!row) throw notFound("File");
  return row.workspace_id;
}
