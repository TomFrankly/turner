import type { Client } from '@notionhq/client';

/** A new file in the form in which a Files property takes it. It must be attached within an hour. */
export interface AttachedFile {
  type: 'file_upload';
  name: string;
  file_upload: { id: string };
}

export async function uploadFile(
  notion: Client,
  name: string,
  data: string | Buffer,
  type: string,
): Promise<AttachedFile> {
  const { id } = await notion.fileUploads.create({
    mode: 'single_part',
    filename: name,
    content_type: type,
  });
  await notion.fileUploads.send({
    file_upload_id: id,
    file: { filename: name, data: new Blob([data as BlobPart], { type }) },
  });
  return { type: 'file_upload', name, file_upload: { id } };
}
