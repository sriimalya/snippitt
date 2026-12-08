// actions/upload/generatePresignedUrl.ts
"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-providers";
import { generatePresignedUrl as generateS3PresignedUrl} from "@/lib/aws_s3";
import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/ratelimit";

const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

export interface GeneratePresignedUrlInput {
  fileName: string;
  fileType: string;
  fileSize?: number;
}

export interface PresignedUrlResponse {
  uploadUrl: string;
  key: string;
  fileUrl: string;
}

export async function generatePresignedUrlAction(
  input: GeneratePresignedUrlInput
): Promise<{
  success: boolean;
  message: string;
  code?: string;
  data?: { uploadUrl: string; key: string; fileUrl: string };
}> {
  try {
    // 1. Check Rate Limiting
    const headerList = await headers();
    const ip = headerList.get("x-forwarded-for") ?? "127.0.0.1";
    
    // Using a specific key for this action to group limits correctly
    const rateLimitResult = await checkRateLimit("s3_upload", ip);

    if (!rateLimitResult.success) {
      return {
        success: false,
        message: "Too many upload requests. Please try again later.",
        code: "RATE_LIMIT_EXCEEDED",
      };
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return {
        success: false,
        message: "Unauthorized",
        code: "UNAUTHORIZED",
      };
    }

    const { fileName, fileType, fileSize } = input;

    if (!fileName || !fileType) {
      return {
        success: false,
        message: "fileName and fileType are required",
        code: "MISSING_FILE_NAME_OR_FILE_TYPE",
      };
    }

    if (typeof fileSize === "number") {
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_UPLOAD_SIZE_BYTES) {
        return {
          success: false,
          message: "File size must be between 1 byte and 10MB",
          code: "INVALID_FILE_SIZE",
        };
      }
    }

    // Validate file type
    const allowedTypes = [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/gif",
      "image/webp",
      "video/mp4",
      "video/avi",
      "video/mov",
      "video/quicktime",
      "video/wmv",
      "video/webm",
    ];

    if (!allowedTypes.includes(fileType)) {
      return {
        success: false,
        message: "File type not supported",
        code: "FILE_TYPE_NOT_SUPPORTED",
      };
    }

    // FIX: Call the S3 function with correct parameters
    const presignedData = await generateS3PresignedUrl(
      fileName,    // string
      fileType,    // string  
      session.user.id, // string
      fileSize     // number | undefined
    );

    return {
      success: true,
      message: "Presigned URL generated successfully",
      data: presignedData,
    };
  } catch (error) {
    console.error("Presigned URL generation error:", error);
    return {
      success: false,
      message: "Internal server error",
      code: "INTERNAL_SERVER_ERROR",
    };
  }
}