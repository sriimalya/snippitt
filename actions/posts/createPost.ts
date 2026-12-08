"use server";

import { z } from "zod";
import { headers } from "next/headers";
import prisma from "@/lib/prisma";
import { CreatePostSchema } from "@/schemas/post";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-providers";
import { revalidateTag } from "next/cache";
import { processUploadLink } from "@/lib/aws_s3";
import { sanitizeRichText } from "@/lib/richtext";
import { checkRateLimit } from "@/lib/ratelimit";
import { Visibility } from "@/app/generated/prisma/enums";

export async function createPost(data: z.input<typeof CreatePostSchema>) {
  try {
    const headerList = await headers();
    const ip = headerList.get("x-forwarded-for") ?? "127.0.0.1";
    const rateLimit = await checkRateLimit("create_post", ip, "social");

    if (!rateLimit.success) {
      return {
        success: false,
        message: "Too many requests. Please try again shortly.",
        code: "RATE_LIMIT_EXCEEDED",
      };
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return {
        success: false,
        message: "You must be logged in to create a post",
        code: "UNAUTHORIZED",
      };
    }

    const userId = session.user.id;

    // Validate input (only title is required; all other fields default cleanly)
    const validatedData = CreatePostSchema.parse(data);
    const { title, description, category, tags, images, visibility, isDraft } =
      validatedData;

    const sanitizedDescription = sanitizeRichText(description);

    const uniqueTags = Array.from(
      new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
    );

    // Process images/videos if any
    let processedImages: { url: string; description: string; isCover: boolean }[] = [];
    if (images && images.length > 0) {
      processedImages = await Promise.all(
        images.map(async (img) => {
          try {
            const finalUrl = await processUploadLink(img.url, userId, {
              requireTempUpload: true,
            });
            if (!finalUrl) {
              throw new Error(`processUploadLink returned null for URL: ${img.url}`);
            }
            return { ...img, url: finalUrl };
          } catch (error: any) {
            if (error.message === "SOURCE_MISSING") {
              console.error(`New image missing from S3: ${img.url}`);
              throw new Error(
                "One of your uploads is missing. Please remove it and try again.",
              );
            }
            throw error;
          }
        }),
      );
    }

    const finalVisibility = isDraft ? Visibility.PRIVATE : visibility;

    // Create post
    const post = await prisma.post.create({
      data: {
        title,
        description: sanitizedDescription,
        category,
        userId,
        isDraft,
        visibility: finalVisibility,

        ...(uniqueTags.length > 0 && {
          tags: {
            create: uniqueTags.map((tag) => ({
              tag: {
                connectOrCreate: {
                  where: { name: tag },
                  create: { name: tag },
                },
              },
            })),
          },
        }),

        ...(processedImages.length > 0 && {
          images: {
            create: processedImages.map((img) => ({
              url: img.url,
              description: img.description,
              isCover: img.isCover,
            })),
          },
        }),
      },
      include: {
        tags: { include: { tag: true } },
      },
    });

    if (!isDraft && finalVisibility === Visibility.PUBLIC) {
      revalidateTag("explore-feed", "default");
    }

    return {
      success: true,
      message: isDraft ? "Draft saved successfully" : "Post created successfully",
      data: post,
    };
  } catch (error) {
    console.error("Error creating post:", error);

    if (error instanceof z.ZodError) {
      return {
        success: false,
        message: error.issues[0]?.message || "Validation failed",
        code: "VALIDATION_ERROR",
      };
    }

    if (error instanceof Error && error.message === "UNAUTHORIZED_UPLOAD") {
      return {
        success: false,
        message: "Invalid media upload reference",
        code: "UNAUTHORIZED_UPLOAD",
      };
    }

    if (error instanceof Error && error.message.includes("missing")) {
      return {
        success: false,
        message: error.message,
        code: "UPLOAD_MISSING",
      };
    }

    return {
      success: false,
      message: "An error occurred while creating the post",
      code: "CREATE_POST_FAILED",
    };
  }
}
