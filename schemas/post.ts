import { z } from "zod";
import { Category, Visibility as PrismaVisibility } from "@/app/generated/prisma/enums";

export const POST_LIMITS = {
  TITLE_MAX: 255,
  DESCRIPTION_TEXT_MAX: 5000,
  DESCRIPTION_HTML_MAX: 20000,
  TAG_MAX_LENGTH: 50,
  TAGS_MAX: 10,
  IMAGES_MAX: 10,
  IMAGE_DESCRIPTION_MAX: 500,
} as const;

const CreateImageSchema = z.object({
  url: z.string().min(1, "Media URL is required"),
  description: z.string().max(POST_LIMITS.IMAGE_DESCRIPTION_MAX).optional().default(""),
  isCover: z.boolean().optional().default(false),
});

export const CreatePostSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required")
    .max(POST_LIMITS.TITLE_MAX, "Title is too long"),

  description: z
    .string()
    .max(POST_LIMITS.DESCRIPTION_HTML_MAX, "Description is too long")
    .optional()
    .default(""),

  category: z.nativeEnum(Category).optional().default(Category.OTHER),

  tags: z
    .array(
      z
        .string()
        .trim()
        .min(1, "Tag cannot be empty")
        .max(POST_LIMITS.TAG_MAX_LENGTH, "Tag is too long"),
    )
    .max(POST_LIMITS.TAGS_MAX, "Too many tags")
    .optional()
    .default([]),

  visibility: z
    .nativeEnum(PrismaVisibility)
    .optional()
    .default(PrismaVisibility.PUBLIC),

  isDraft: z.boolean().optional().default(false),

  images: z
    .array(CreateImageSchema)
    .max(POST_LIMITS.IMAGES_MAX, "Maximum 10 files allowed")
    .optional()
    .default([]),
});

export type CreatePostInput = z.infer<typeof CreatePostSchema>;

// ==================New====================
export interface User {
  id: string;
  username: string;
  avatar?: string | null;
}

export interface Counts {
  likes: number;
  comments: number;
  savedBy: number;
}

export type Visibility = "PUBLIC" | "PRIVATE" | "FOLLOWERS";

// schemas/post.ts
export interface PostImage {
  id: string;
  url: string;
  description: string | null;
  isCover: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Post {
  id: string;
  title: string;
  description: string;
  category: string;
  visibility: Visibility;
  isDraft: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
  
  // User info
  user: User;
  
  // Cover image (with signed URL)
  coverImage?: string | null;
  
  // All images
  images: PostImage[];
  
  // Tags
  tags: string[];
  
  // Counts
  _count: Counts;
  
  // User engagement flags
  isLiked: boolean;
  isSaved: boolean;
  
  // For navigation
  linkTo?: string;
}