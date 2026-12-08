import { generatePresignedUrlAction } from "@/actions/upload";

/**
 * Requests a presigned S3 PUT URL and uploads the file directly from the browser.
 * Returns the temporary S3 fileUrl for committing via server actions.
 */
export async function uploadFileToS3(
  file: File,
  signal?: AbortSignal,
): Promise<string> {
  const res = await generatePresignedUrlAction({
    fileName: file.name,
    fileType: file.type,
    fileSize: file.size,
  });

  if (!res.success || !res.data) {
    throw new Error(res.message || "Failed to get upload URL");
  }

  const uploadRes = await fetch(res.data.uploadUrl, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": file.type },
    signal,
  });

  if (!uploadRes.ok) {
    throw new Error("S3 upload failed");
  }

  return res.data.fileUrl;
}
