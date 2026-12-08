"use client";

import React, {
  useRef,
  useState,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import { useParams, useRouter } from "next/navigation";
import { useDropzone } from "react-dropzone";
import { toast } from "sonner";
import Image from "next/image";
import Button from "@/app/components/Button";
import {
  Upload,
  Image as ImageIcon,
  Video,
  CheckCircle,
  AlertCircle,
  Loader2,
  ArrowLeft,
  Star,
  FileText,
  Save,
  Zap,
  Camera,
  Trash2,
  X,
  Search,
  Sparkles,
  Hash,
  Tag,
  ChevronDown,
  Maximize2,
  RefreshCw,
} from "lucide-react";
import { getPost } from "@/actions/posts/getPost";
import { deletePost } from "@/actions/posts/deletePost";
import { Category, Visibility } from "@/app/generated/prisma/enums";
import type { Post } from "@/schemas/post";
import { POST_LIMITS } from "@/schemas/post";
import { stripHtmlToText } from "@/lib/richtext-utils";
import { updatePost } from "@/actions/posts/updatePost";
import { generatePresignedUrlAction } from "@/actions/upload";
import { getTags, checkTagExists } from "@/actions/tags";
import { VisibilityPanel } from "../general/VisibilityPanel";
import { MediaPreviewModal } from "./MediaPreviewModal";
import { DeleteModal } from "../general/DeleteModal";
import { RichTextEditor } from "../general/RichTextEditor";
import { isVideoUrl } from "@/lib/aws_s3";

// NEW: Video component with loading state (doesn't affect existing logic)
const VideoThumbnail = ({
  src,
  className,
}: {
  src: string;
  className?: string;
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  if (hasError || !src) {
    return (
      <div
        className={`${className} bg-gray-100 flex flex-col items-center justify-center gap-1`}
      >
        <Video size={16} className="text-gray-400" />
        <span className="text-[10px] text-gray-400">Video unavailable</span>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full">
      {isLoading && (
        <div className="absolute inset-0 bg-gray-100 flex items-center justify-center z-10">
          <Loader2 size={16} className="animate-spin text-gray-400" />
        </div>
      )}
      <video
        src={src}
        muted
        preload="metadata"
        className={`${className} ${isLoading ? "opacity-0" : "opacity-100"} transition-opacity duration-200`}
        onLoadedData={() => setIsLoading(false)}
        onError={() => {
          setHasError(true);
          setIsLoading(false);
        }}
      />
    </div>
  );
};

interface FileWithMetadata {
  id: string;
  name: string;
  file: File | null;
  preview: string;
  description: string;
  uploadProgress: number;
  isUploaded: boolean;
  s3Key?: string;
  s3Url?: string;
  isCover: boolean;
  fileType: "image" | "video";
  existingImageId?: string;
  uploadError?: string;
  retryCount: number;
}

const DEFAULT_PREVIEW_IMAGE = "/assets/default.svg";

/** Safely returns a valid src for <Image>. Falls back to default placeholder for null/empty/falsy. */
const safeSrc = (url: string | null | undefined) =>
  url && url.trim() !== "" ? url : DEFAULT_PREVIEW_IMAGE;

const inputBase =
  "w-full px-4 py-3 rounded-xl border bg-gray-50 focus:bg-white text-sm text-gray-900 placeholder-gray-400 outline-none transition-all";

const inputClass = (hasError = false) =>
  `${inputBase} focus:ring-2 ${
    hasError
      ? "border-red-300 focus:border-red-400 focus:ring-red-100"
      : "border-gray-200 hover:border-indigo-200 focus:border-indigo-500 focus:ring-indigo-100"
  }`;

const Field = ({
  label,
  counter,
  error,
  children,
}: {
  label: string;
  counter?: string;
  error?: string;
  children: React.ReactNode;
}) => (
  <div className="space-y-2">
    <div className="flex items-center justify-between px-0.5">
      <label className="text-sm font-semibold text-gray-900">{label}</label>
      {counter && (
        <span className="text-xs text-gray-400 tabular-nums">{counter}</span>
      )}
    </div>
    {children}
    {error && (
      <p className="flex items-center gap-1.5 text-xs text-red-600 font-medium">
        <span className="w-1 h-1 rounded-full bg-red-500 inline-block flex-shrink-0" />
        {error}
      </p>
    )}
  </div>
);

const MAX_SIZE_MB = 10;
const MAX_FILES = 10;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

const EditPostForm = () => {
  const params = useParams();
  const router = useRouter();
  const postId = params.id as string;

  /* state */
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [post, setPost] = useState<Post | null>(null);
  const [files, setFiles] = useState<FileWithMetadata[]>([]);
  const [viewMode, setViewMode] = useState<"details" | "media">("media");

  const [formData, setFormData] = useState({
    title: "",
    description: "",
    category: "" as Category,
    tags: [] as string[],
    isDraft: false,
    visibility: "PRIVATE" as Visibility,
  });

  /* tag state */
  const [tagSearch, setTagSearch] = useState("");
  const [dbTags, setDbTags] = useState<string[]>([]);
  const [isTagInDb, setIsTagInDb] = useState(false);
  const [isCheckingTag, setIsCheckingTag] = useState(false);

  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    setIsMobile(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  }, []);

  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLInputElement>(null);

  const [previewFile, setPreviewFile] = useState<{
    src: string;
    type: "image" | "video";
    name: string;
  } | null>(null);
  const [previewError, setPreviewError] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<{
    count: number;
    resolve: (value: boolean) => void;
  } | null>(null);

  // Refs for preventing race conditions and cleanup
  const isUploadingRef = useRef(false);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeUploadsRef = useRef<Map<string, Promise<FileWithMetadata | null>>>(
    new Map(),
  );
  const tagSearchAbortRef = useRef<AbortController | null>(null);
  const filesRef = useRef(files);

  const confirmUpload = (count: number): Promise<boolean> =>
    new Promise((resolve) => setPendingConfirm({ count, resolve }));

  /* ── fetch tags ── */
  useEffect(() => {
    getTags().then((res) => {
      if (res.success && res.data) setDbTags(res.data);
    });
  }, []);

  useEffect(() => {
    if (tagSearch.trim().length < 2) {
      setIsTagInDb(false);
      setIsCheckingTag(false);
      return;
    }

    // Cancel previous request
    if (tagSearchAbortRef.current) {
      tagSearchAbortRef.current.abort();
    }

    tagSearchAbortRef.current = new AbortController();
    setIsCheckingTag(true);
    setIsTagInDb(false);

    const delayDebounceFn = setTimeout(async () => {
      const capturedSearch = tagSearch.trim();
      try {
        const { exists } = await checkTagExists(capturedSearch);
        // Only update if the search hasn't changed
        if (tagSearch.trim() === capturedSearch) {
          setIsTagInDb(exists);
        }
      } catch (error: any) {
        if (error.name !== "AbortError") {
          console.error("Tag check failed:", error);
        }
      } finally {
        if (tagSearch.trim() === capturedSearch) {
          setIsCheckingTag(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(delayDebounceFn);
      if (tagSearchAbortRef.current) {
        tagSearchAbortRef.current.abort();
        tagSearchAbortRef.current = null;
      }
    };
  }, [tagSearch]);

  const tagOptions = useMemo(() => {
    const map = new Map<string, string>();
    dbTags.forEach((t) => {
      map.set(t.toLowerCase(), t.charAt(0).toUpperCase() + t.slice(1));
    });
    return Array.from(map.values());
  }, [dbTags]);

  const canCreateTag = useMemo(() => {
    const searchLower = tagSearch.trim().toLowerCase();
    if (!searchLower) return false;
    if (isCheckingTag) return false;

    const inVisibleList = tagOptions.some(
      (t) => t.toLowerCase() === searchLower,
    );
    const isAlreadySelected = formData.tags.some(
      (t) => t.toLowerCase() === searchLower,
    );

    return !inVisibleList && !isAlreadySelected && !isTagInDb;
  }, [tagSearch, tagOptions, formData.tags, isTagInDb, isCheckingTag]);

  /* ── fetch post ── */
  useEffect(() => {
    if (!postId) return;
    (async () => {
      try {
        setIsLoading(true);
        const result = await getPost(postId);
        if (result.success && result.data) {
          const d = result.data;
          setPost(d);
          setFormData({
            title: d.title,
            description: d.description,
            category: d.category as Category,
            tags: d.tags || [],
            isDraft: d.isDraft ?? false,
            visibility: d.visibility ?? "PRIVATE",
          });

          setFiles(
            d.images.map((img: any, i: number) => {
              const rawName =
                img.url.split("?")[0].split("/").pop() || `file-${i + 1}`;
              const extractedName =
                rawName.split("-").slice(3).join("-") || rawName;

              // FIXED: Better video detection using the helper that handles signed URLs
              const isVideo = isVideoUrl(img.url);

              return {
                id: img.id || `existing-${i}`,
                name: extractedName,
                file: null,
                preview: img.url,
                description: img.description || "",
                uploadProgress: 100,
                isUploaded: true,
                s3Url: img.url,
                isCover: img.isCover || false,
                fileType: isVideo ? "video" : "image",
                existingImageId: img.id,
                retryCount: 0,
              };
            }),
          );
        } else {
          toast.error(result.message || "Failed to load post");
          router.push("/my-posts");
        }
      } catch {
        toast.error("Failed to load post");
        router.push("/my-posts");
      } finally {
        setIsLoading(false);
      }
    })();
  }, [postId, router]);

  /* cleanup blob URLs and abort uploads on unmount */
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasPendingUploads = filesRef.current.some(
        (f) => !f.isUploaded && f.file !== null,
      );
      if (hasPendingUploads) {
        e.preventDefault();
        e.returnValue =
          "You have pending uploads. Are you sure you want to leave?";
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);

      // Abort all ongoing uploads
      abortControllersRef.current.forEach((controller, id) => {
        controller.abort();
        abortControllersRef.current.delete(id);
      });

      // Revoke all blob URLs
      filesRef.current.forEach((f) => {
        if (f.preview.startsWith("blob:")) {
          URL.revokeObjectURL(f.preview);
        }
      });
    };
  }, []);

  /* ── file helpers ── */
  const detectFileType = useCallback(
    (file: File): "image" | "video" =>
      file.type.startsWith("image/") ? "image" : "video",
    [],
  );

  const onDrop = useCallback(
    (accepted: File[], rejected: any[]) => {
      // Handle limit for total files
      if (files.length + accepted.length > MAX_FILES) {
        toast.error(`Maximum ${MAX_FILES} files allowed`);
        return;
      }

      // Handle automatic rejections (Size or Type)
      if (rejected.length > 0) {
        rejected.forEach(({ file, errors }) => {
          errors.forEach((err: any) => {
            if (err.code === "file-too-large") {
              toast.error(`"${file.name}" is too large. Max ${MAX_SIZE_MB}MB`);
            }
            if (err.code === "file-invalid-type") {
              toast.error(`"${file.name}" is an unsupported file type`);
            }
          });
        });
      }

      // Process valid files
      const newFiles = accepted.map((f, i) => ({
        id: `new-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: f.name,
        file: f,
        preview: URL.createObjectURL(f),
        description: "",
        uploadProgress: 0,
        isUploaded: false,
        isCover: files.length === 0 && i === 0 && detectFileType(f) === "image",
        fileType: detectFileType(f),
        retryCount: 0,
      }));

      if (newFiles.length > 0) {
        setFiles((prev) => [...prev, ...newFiles]);
        newFiles.forEach((nf) => {
          const p = uploadWithRetry(nf)
            .then((uploaded) => {
              setFiles((prev) =>
                prev.map((f) => (f.id === nf.id ? uploaded : f)),
              );
              return uploaded;
            })
            .catch(() => null)
            .finally(() => {
              activeUploadsRef.current.delete(nf.id);
            });
          activeUploadsRef.current.set(nf.id, p);
        });
      }
    },
    [files.length, detectFileType],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "image/jpeg": [".jpeg", ".jpg"],
      "image/png": [".png"],
      "image/gif": [".gif"],
      "image/webp": [".webp"],
      "video/mp4": [".mp4"],
      "video/webm": [".webm"],
      "video/x-msvideo": [".avi"],
      "video/quicktime": [".mov"],
    },
    multiple: true,
    maxSize: MAX_SIZE_MB * 1024 * 1024,
  });

  const uploadSingleFile = useCallback(
    async (
      fd: FileWithMetadata,
      retryAttempt = 0,
    ): Promise<FileWithMetadata> => {
      // Create abort controller for this upload
      const abortController = new AbortController();
      abortControllersRef.current.set(fd.id, abortController);

      try {
        // Get presigned URL
        const r = await generatePresignedUrlAction({
          fileName: fd.file!.name,
          fileType: fd.file!.type,
          fileSize: fd.file!.size,
        });

        if (!r.success || !r.data) {
          throw new Error(r.message || "Failed to get upload URL");
        }

        const { uploadUrl, key, fileUrl } = r.data;

        // Upload with XHR for progress tracking
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", uploadUrl, true);
          xhr.setRequestHeader("Content-Type", fd.file!.type);

          // Set timeout for slow uploads (5 minutes)
          xhr.timeout = 5 * 60 * 1000;

          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
              const progress = Math.round((e.loaded / e.total) * 100);
              setFiles((prev) =>
                prev.map((f) =>
                  f.id === fd.id ? { ...f, uploadProgress: progress } : f,
                ),
              );
            }
          };

          xhr.onload = () => {
            if (xhr.status === 200) {
              // Validate that we received the file metadata
              if (!fileUrl || !key) {
                reject(
                  new Error("S3 returned success but missing file metadata"),
                );
                return;
              }
              resolve();
            } else {
              reject(new Error(`Upload failed with status ${xhr.status}`));
            }
          };

          xhr.onerror = () => reject(new Error("Network error"));
          xhr.ontimeout = () => reject(new Error("Upload timeout"));

          // Connect abort controller
          abortController.signal.addEventListener("abort", () => {
            xhr.abort();
            reject(new Error("Upload cancelled"));
          });

          xhr.send(fd.file!);
        });

        // Return updated file metadata
        return {
          ...fd,
          isUploaded: true,
          s3Key: key,
          s3Url: fileUrl,
          uploadProgress: 100,
          uploadError: undefined,
          retryCount: retryAttempt,
        };
      } catch (error: any) {
        // Don't treat abort as error for retry purposes
        if (error.message === "Upload cancelled") {
          throw error;
        }

        // Update error state
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fd.id
              ? {
                  ...f,
                  uploadError: error.message || "Upload failed",
                  uploadProgress: 0,
                }
              : f,
          ),
        );

        throw error;
      } finally {
        abortControllersRef.current.delete(fd.id);
      }
    },
    [],
  );

  const uploadWithRetry = useCallback(
    async (fd: FileWithMetadata): Promise<FileWithMetadata> => {
      let lastError: Error | null = null;
      const currentRetry = fd.retryCount;

      for (let attempt = currentRetry; attempt < MAX_RETRIES; attempt++) {
        try {
          // Update retry count
          setFiles((prev) =>
            prev.map((f) =>
              f.id === fd.id ? { ...f, retryCount: attempt } : f,
            ),
          );

          const result = await uploadSingleFile(fd, attempt);
          return result;
        } catch (error: any) {
          lastError = error;

          // Don't retry if cancelled
          if (error.message === "Upload cancelled") {
            throw error;
          }

          // Show retry notification for first failure
          if (attempt === 0) {
            toast.error(
              `Upload failed for ${fd.name}. Retrying... (${MAX_RETRIES - 1} attempts left)`,
            );
          }

          // Wait before retry (exponential backoff)
          if (attempt < MAX_RETRIES - 1) {
            await new Promise((resolve) =>
              setTimeout(resolve, RETRY_DELAY_MS * Math.pow(2, attempt)),
            );
          }
        }
      }

      throw new Error(
        lastError?.message ||
          `Failed to upload ${fd.name} after ${MAX_RETRIES} attempts`,
      );
    },
    [uploadSingleFile],
  );

  const uploadFiles = useCallback(async (): Promise<
    FileWithMetadata[] | null
  > => {
    // Prevent concurrent uploads
    if (isUploadingRef.current) {
      toast.warning("Upload already in progress");
      return null;
    }

    const pending = files.filter((f) => !f.isUploaded && f.file !== null);
    if (!pending.length) return files;

    setIsUploading(true);
    isUploadingRef.current = true;

    // Show toast for upload start
    const uploadToast = toast.loading(`Uploading ${pending.length} file(s)...`);

    try {
      // Upload files in parallel with individual retry handling
      const uploadResults = await Promise.allSettled(
        pending.map((fd) => uploadWithRetry(fd)),
      );

      const successful: FileWithMetadata[] = [];
      const failed: { file: FileWithMetadata; error: any }[] = [];

      uploadResults.forEach((result, index) => {
        if (result.status === "fulfilled") {
          successful.push(result.value);
        } else {
          failed.push({
            file: pending[index],
            error: result.reason,
          });
        }
      });

      // Merge results back into file list
      const finalFiles = files.map((f) => {
        const uploaded = successful.find((uf) => uf.id === f.id);
        if (uploaded) return uploaded;

        const failedFile = failed.find((ff) => ff.file.id === f.id);
        if (failedFile) {
          return {
            ...f,
            uploadError: failedFile.error.message,
            uploadProgress: 0,
          };
        }

        return f;
      });

      setFiles(finalFiles);

      // Show summary toast
      if (successful.length === pending.length) {
        toast.success(`Successfully uploaded ${successful.length} file(s)`, {
          id: uploadToast,
        });
      } else if (successful.length > 0) {
        toast.warning(
          `Uploaded ${successful.length} of ${pending.length} files. ${failed.length} failed. Click retry on failed files.`,
          { id: uploadToast, duration: 5000 },
        );
      } else {
        toast.error(
          `All ${pending.length} uploads failed. Please check your connection and try again.`,
          {
            id: uploadToast,
            duration: 5000,
          },
        );
      }

      return finalFiles;
    } catch (error: any) {
      console.error("Upload batch error:", error);
      toast.error("Upload system error. Please try again.", {
        id: uploadToast,
      });
      return null;
    } finally {
      setIsUploading(false);
      isUploadingRef.current = false;
    }
  }, [files, uploadWithRetry]);

  const retryFailedUpload = useCallback(
    async (fileId: string) => {
      const fileToRetry = files.find((f) => f.id === fileId);
      if (!fileToRetry || fileToRetry.isUploaded) return;

      // Clear error and reset progress
      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? { ...f, uploadError: undefined, uploadProgress: 0, retryCount: 0 }
            : f,
        ),
      );

      try {
        const result = await uploadWithRetry({
          ...fileToRetry,
          retryCount: 0,
        });

        setFiles((prev) => prev.map((f) => (f.id === fileId ? result : f)));

        toast.success(`Successfully uploaded ${fileToRetry.name}`);
      } catch (error: any) {
        toast.error(`Failed to upload ${fileToRetry.name}: ${error.message}`);
      }
    },
    [files, uploadWithRetry],
  );

  const handleCameraCapture = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.files?.length) return;

      const accepted: File[] = [];
      const rejected: {
        file: File;
        errors: { code: string; message: string }[];
      }[] = [];

      Array.from(e.target.files).forEach((file) => {
        const errors: { code: string; message: string }[] = [];

        if (file.size > MAX_SIZE_MB * 1024 * 1024) {
          errors.push({
            code: "file-too-large",
            message: `File exceeds ${MAX_SIZE_MB}MB`,
          });
        }

        if (
          !file.type.startsWith("image/") &&
          !file.type.startsWith("video/")
        ) {
          errors.push({
            code: "file-invalid-type",
            message: "Unsupported file type",
          });
        }

        if (errors.length > 0) {
          rejected.push({ file, errors });
        } else {
          accepted.push(file);
        }
      });

      if (rejected.length > 0) {
        rejected.forEach(({ file, errors }) => {
          errors.forEach((err) => {
            if (err.code === "file-too-large")
              toast.error(`"${file.name}" is too large. Max ${MAX_SIZE_MB}MB`);
            if (err.code === "file-invalid-type")
              toast.error(`"${file.name}" is an unsupported file type`);
          });
        });
      }

      if (!accepted.length) return;

      if (files.length + accepted.length > MAX_FILES) {
        toast.error(`Maximum ${MAX_FILES} files allowed`);
        return;
      }

      // Use createObjectURL for camera files (modern browsers handle this well)
      const cameraFiles: FileWithMetadata[] = accepted.map((file, idx) => ({
        id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
        name: file.name,
        file,
        preview: URL.createObjectURL(file),
        description: "",
        uploadProgress: 0,
        isUploaded: false,
        isCover:
          filesRef.current.length === 0 &&
          idx === 0 &&
          detectFileType(file) === "image",
        fileType: detectFileType(file),
        retryCount: 0,
      }));

      setFiles((prev) => [...prev, ...cameraFiles]);
      cameraFiles.forEach((cf) => {
        const p = uploadWithRetry(cf)
          .then((uploaded) => {
            setFiles((prev) =>
              prev.map((f) => (f.id === cf.id ? uploaded : f)),
            );
            return uploaded;
          })
          .catch(() => null)
          .finally(() => {
            activeUploadsRef.current.delete(cf.id);
          });
        activeUploadsRef.current.set(cf.id, p);
      });

      e.target.value = "";
    },
    [files.length, detectFileType],
  );

  const removeFile = useCallback((index: number) => {
    const target = filesRef.current[index];
    if (!target) return;

    // Abort upload if in progress
    if (!target.isUploaded && abortControllersRef.current.has(target.id)) {
      abortControllersRef.current.get(target.id)?.abort();
      abortControllersRef.current.delete(target.id);
    }
    activeUploadsRef.current.delete(target.id);

    if (!target.isUploaded && target.preview.startsWith("blob:")) {
      URL.revokeObjectURL(target.preview);
    }

    const willAutoSelectCover =
      target.isCover &&
      filesRef.current.some((f, i) => i !== index && f.fileType === "image");

    setFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (target.isCover) {
        const fi = next.findIndex((f) => f.fileType === "image");
        if (fi !== -1) {
          next[fi] = { ...next[fi], isCover: true };
        }
      }
      return next;
    });

    if (willAutoSelectCover) {
      toast.info("New cover auto-selected");
    }
    toast.success("File removed");
  }, []);

  const setCoverImage = useCallback(
    (index: number) => {
      if (files[index].fileType !== "image") {
        toast.error("Only images can be the cover");
        return;
      }

      const isAlreadyCover = files[index].isCover;

      setFiles((prev) =>
        prev.map((f, i) => ({
          ...f,
          isCover: isAlreadyCover
            ? false
            : i === index && f.fileType === "image",
        })),
      );

      toast.success(isAlreadyCover ? "Cover removed" : "Cover image set");
    },
    [files],
  );

  const updateFileDescription = useCallback(
    (index: number, description: string) => {
      setFiles((prev) => {
        const n = [...prev];
        n[index].description = description;
        return n;
      });
    },
    [],
  );

  const toggleTag = useCallback((tag: string) => {
    setFormData((prev) => {
      const exists = prev.tags.some(
        (t) => t.toLowerCase() === tag.toLowerCase(),
      );
      return {
        ...prev,
        tags: exists
          ? prev.tags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
          : [...prev.tags, tag],
      };
    });
  }, []);

  /* ── submit ── */
  const handleSubmit = useCallback(async () => {
    if (!formData.title.trim()) {
      toast.error("Please enter a title");
      return;
    }
    if (
      stripHtmlToText(formData.description).length >
      POST_LIMITS.DESCRIPTION_TEXT_MAX
    ) {
      toast.error(
        `Description must be ${POST_LIMITS.DESCRIPTION_TEXT_MAX.toLocaleString()} characters or fewer`,
      );
      return;
    }

    // Wait for any in-flight background uploads first
    const inFlight = Array.from(activeUploadsRef.current.values());
    let resolvedInFlight: FileWithMetadata[] = [];
    if (inFlight.length > 0) {
      const results = await Promise.all(inFlight);
      resolvedInFlight = results.filter(
        (r): r is FileWithMetadata => r !== null,
      );
    }

    let currentFilesForSubmit = filesRef.current.map(
      (f) => resolvedInFlight.find((r) => r.id === f.id) || f,
    );

    // Check for files with upload errors
    const failedUploads = currentFilesForSubmit.filter(
      (f) => f.uploadError && !f.isUploaded,
    );
    if (failedUploads.length > 0) {
      toast.error(
        `${failedUploads.length} file(s) failed to upload. Please retry them before saving.`,
      );
      return;
    }

    const pending = currentFilesForSubmit.filter(
      (f) => !f.isUploaded && f.file !== null,
    );

    if (pending.length) {
      const uploadedFiles = await uploadFiles();
      if (!uploadedFiles) {
        toast.error(
          "Some uploads failed. Please retry failed files before saving.",
        );
        return;
      }

      const stillFailed = uploadedFiles.filter((f) => f.uploadError);
      if (stillFailed.length > 0) {
        toast.error(
          `${stillFailed.length} file(s) still failed. Please retry them individually.`,
        );
        return;
      }

      currentFilesForSubmit = uploadedFiles;
    }

    // Handle cover image validation
    const images = currentFilesForSubmit.filter((f) => f.fileType === "image");
    if (images.length && !currentFilesForSubmit.some((f) => f.isCover)) {
      const autoSet = window.confirm(
        "No cover image selected. Would you like to automatically set the first image as cover?",
      );

      if (!autoSet) {
        toast.error("Please select a cover image before submitting");
        return;
      }

      const firstImageIndex = currentFilesForSubmit.findIndex(
        (f) => f.fileType === "image",
      );
      if (firstImageIndex !== -1) {
        currentFilesForSubmit = currentFilesForSubmit.map((f, i) => ({
          ...f,
          isCover: i === firstImageIndex,
        }));
        setFiles(currentFilesForSubmit);
        toast.info("Auto-set first image as cover");
      }
    }

    setIsSubmitting(true);
    try {
      // Final validation: Ensure all files marked as uploaded have S3 URLs
      const invalidFiles = currentFilesForSubmit.filter(
        (f) => f.isUploaded && !f.s3Url && !f.existingImageId,
      );

      if (invalidFiles.length > 0) {
        toast.error(
          `${invalidFiles.length} file(s) are missing upload data. Please remove and re-upload them.`,
        );
        setIsSubmitting(false);
        return;
      }

      const result = await updatePost({
        id: postId,
        title: formData.title,
        description: formData.description,
        category: formData.category,
        tags: formData.tags,
        visibility: formData.isDraft ? "PRIVATE" : formData.visibility,
        isDraft: formData.isDraft,
        images: currentFilesForSubmit.map((f) => ({
          url: f.s3Url || f.preview,
          description: f.description,
          isCover: f.isCover,
          existingImageId: f.existingImageId,
        })),
      });

      if (result.success && result.data) {
        setIsSubmitting(false);
        setIsRedirecting(true);
        toast.success(formData.isDraft ? "Saved as draft" : "Post saved!");

        // Cleanup old blob URLs
        currentFilesForSubmit.forEach((f) => {
          if (f.preview.startsWith("blob:")) URL.revokeObjectURL(f.preview);
        });

        // Update local state with fresh signed URLs (clean filename, no ?X-Amz-... query string)
        const updatedPost = result.data;
        if (updatedPost.images) {
          setFiles(
            updatedPost.images.map((img, idx) => {
              const rawName =
                img.url.split("?")[0].split("/").pop() || `file-${idx + 1}`;
              const extractedName =
                rawName.split("-").slice(2).join("-") || rawName;
              const isVideo = isVideoUrl(img.url);
              return {
                id: img.id,
                name: extractedName,
                file: null,
                preview: img.url,
                description: img.description || "",
                uploadProgress: 100,
                isUploaded: true,
                s3Url: img.url,
                isCover: img.isCover || false,
                fileType: isVideo ? "video" : "image",
                existingImageId: img.id,
                retryCount: 0,
              };
            }),
          );
        }

        setTimeout(() => router.push(`/posts/${postId}`), 200);
      } else {
        toast.error(result.message || "Failed to save");
      }
    } catch (e: any) {
      console.error("Submit Error:", e);
      toast.error(e.message || "Failed to save");
    } finally {
      setIsSubmitting(false);
      setIsRedirecting(false);
    }
  }, [formData, files, postId, uploadFiles, router]);

  /* ── delete ── */
  const handleDelete = useCallback(async () => {
    setIsDeleting(true);
    try {
      const result = await deletePost(postId);
      if (result.success) {
        toast.success("Post deleted");
        router.push("/dashboard/my-posts");
      } else {
        toast.error(result.message || "Failed to delete");
      }
    } catch {
      toast.error("Failed to delete");
    } finally {
      setIsDeleting(false);
      setIsDeleteModalOpen(false);
    }
  }, [postId, router]);

  /* Loading states */
  if (isLoading)
    return (
      <div className="min-h-screen bg-[#F8FAFD] flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-[#5865F2] border-t-transparent rounded-full"></div>
      </div>
    );

  if (!post)
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-10 text-center max-w-sm w-full space-y-4">
          <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5 text-red-500" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-gray-900">
              Post not found
            </h2>
            <p className="text-sm text-gray-400 mt-1">
              The post you&apos;re looking for doesn&apos;t exist.
            </p>
          </div>
          <Button
            onClick={() => router.push("/my-posts")}
            variant="primary"
            size="sm"
            className="rounded-xl shadow-sm shadow-indigo-200"
          >
            Back to My Posts
          </Button>
        </div>
      </div>
    );

  /* Main render */
  return (
    <div className="min-h-screen bg-gray-50">
      {/* Hidden camera inputs */}
      <input
        ref={cameraPhotoRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleCameraCapture}
      />
      <input
        ref={cameraVideoRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="hidden"
        onChange={handleCameraCapture}
      />
      {/* ── Saving overlay */}
      {(isSubmitting || isRedirecting) && (
        <div className="fixed inset-0 bg-black/10 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl border border-gray-100 shadow-xl p-8 max-w-xs w-full mx-4 text-center space-y-3">
            <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto" />
            <div>
              <p className="text-sm font-bold text-gray-900">
                {isRedirecting ? "Opening post page" : "Saving your changes"}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {isRedirecting ? "Almost there..." : "Just a moment..."}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Main content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="space-y-8">
          <header>
            <button
              type="button"
              onClick={() => router.push("/dashboard")}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-indigo-600 transition-colors mb-6 group"
            >
              <ArrowLeft
                size={15}
                className="group-hover:-translate-x-0.5 transition-transform"
              />
              Back
            </button>

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
              <div className="space-y-1">
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-gray-900">
                  Edit Post
                </h1>
                <p className="text-sm text-gray-500">
                  Make changes to your post and save when you&apos;re done.
                </p>
              </div>
            </div>
          </header>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left column (2/3) */}
            <div className="lg:col-span-2 space-y-4">
              {/* Tab bar */}
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-1.5 flex gap-1">
                {(
                  [
                    {
                      key: "details",
                      label: "Details",
                      icon: <FileText size={14} />,
                    },
                    {
                      key: "media",
                      label: `Media (${files.length})`,
                      icon: <ImageIcon size={14} />,
                    },
                  ] as const
                ).map(({ key, label, icon }) => (
                  <button
                    key={key}
                    onClick={() => setViewMode(key)}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all
                    ${
                      viewMode === key
                        ? "bg-primary text-white shadow-sm"
                        : "text-gray-500 hover:text-gray-800 hover:bg-gray-50"
                    }`}
                  >
                    {icon}
                    {label}
                  </button>
                ))}
              </div>

              {/* Details panel */}
              {viewMode === "details" && (
                <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                  {/* progress strip */}
                  <div className="h-1 bg-gray-100">
                    <div className="h-full w-full bg-gradient-to-r from-indigo-500 to-indigo-300" />
                  </div>

                  <div className="divide-y divide-gray-100">
                    {/* Core fields */}
                    <div className="p-6 sm:p-8 space-y-6">
                      <Field
                        label="Title"
                        counter={`${formData.title.length}/${POST_LIMITS.TITLE_MAX}`}
                      >
                        <div className="relative group">
                          <input
                            type="text"
                            value={formData.title}
                            onChange={(e) =>
                              setFormData((p) => ({
                                ...p,
                                title: e.target.value.slice(0, POST_LIMITS.TITLE_MAX),
                              }))
                            }
                            placeholder="Give your post a title…"
                            disabled={isSubmitting}
                            className={inputClass()}
                          />
                          {formData.title && (
                            <button
                              type="button"
                              onClick={() =>
                                setFormData((p) => ({ ...p, title: "" }))
                              }
                              className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-gray-300 hover:text-gray-500 opacity-0 group-focus-within:opacity-100 transition-all"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      </Field>

                      <Field label="Description">
                        <RichTextEditor
                          value={formData.description}
                          onChange={(html) =>
                            setFormData((p) => ({
                              ...p,
                              description: html,
                            }))
                          }
                          placeholder="Describe your post — context, notes, key details…"
                          disabled={isSubmitting}
                          maxLength={POST_LIMITS.DESCRIPTION_TEXT_MAX}
                        />
                      </Field>

                      <Field label="Category">
                        <div className="relative">
                          <select
                            value={formData.category}
                            onChange={(e) =>
                              setFormData((p) => ({
                                ...p,
                                category: e.target.value as Category,
                              }))
                            }
                            disabled={isSubmitting}
                            className={`${inputClass()} appearance-none pr-10 cursor-pointer`}
                          >
                            <option value="">Select a category</option>
                            {Object.values(Category).map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            size={15}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                          />
                        </div>
                      </Field>
                    </div>

                    {/* Tags */}
                    <div className="p-6 sm:p-8 space-y-4 bg-gray-50/60">
                      {/* Header */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Tag size={14} className="text-gray-400" />
                          <span className="text-sm font-semibold text-gray-900">
                            Tags
                          </span>
                          {formData.tags.length > 0 && (
                            <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                              {formData.tags.length} selected
                            </span>
                          )}
                        </div>
                        {formData.tags.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setFormData((prev) => ({ ...prev, tags: [] }))
                            }
                            className="text-xs font-medium text-gray-400 hover:text-red-500 transition-colors"
                          >
                            Clear all
                          </button>
                        )}
                      </div>

                      {/* Search input */}
                      <div className="relative">
                        <Search
                          size={14}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                        />
                        <input
                          type="text"
                          value={tagSearch}
                          onChange={(e) => setTagSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && tagSearch.trim()) {
                              e.preventDefault();
                              toggleTag(tagSearch.trim());
                              setTagSearch("");
                            }
                          }}
                          placeholder="Search or create a tag…"
                          className="w-full pl-9 pr-9 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 focus:bg-white transition-all"
                        />
                        {isCheckingTag && (
                          <Loader2
                            size={13}
                            className="absolute right-8 top-1/2 -translate-y-1/2 text-gray-400 animate-spin"
                          />
                        )}
                        {tagSearch && !isCheckingTag && (
                          <button
                            type="button"
                            onClick={() => setTagSearch("")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>

                      {/* Search results */}
                      {tagSearch.trim() && (
                        <div className="flex flex-wrap gap-2">
                          {/* Existing tag found in DB */}
                          {isTagInDb &&
                            !isCheckingTag &&
                            !formData.tags.some(
                              (t) =>
                                t.toLowerCase() ===
                                tagSearch.trim().toLowerCase(),
                            ) && (
                              <button
                                type="button"
                                onClick={() => {
                                  toggleTag(tagSearch.trim());
                                  setTagSearch("");
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-gray-600 border border-gray-200 hover:border-indigo-200 hover:text-indigo-600 hover:bg-indigo-50 text-xs font-medium transition-all"
                              >
                                <Hash size={10} className="opacity-60" />
                                {tagSearch.trim().charAt(0).toUpperCase() +
                                  tagSearch.trim().slice(1)}
                              </button>
                            )}

                          {/* Create new tag — only when not in DB */}
                          {canCreateTag && !isCheckingTag && (
                            <button
                              type="button"
                              onClick={() => {
                                toggleTag(tagSearch.trim());
                                setTagSearch("");
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-dashed border-indigo-300 text-indigo-600 hover:bg-indigo-50 text-xs font-medium transition-all"
                            >
                              <Sparkles size={11} />
                              Create &quot;{tagSearch.trim()}&quot;
                            </button>
                          )}

                          {/* Still checking */}
                          {isCheckingTag && (
                            <span className="text-xs text-gray-400 py-1.5">
                              Searching…
                            </span>
                          )}
                        </div>
                      )}

                      {/* Selected tags — always visible below search */}
                      {formData.tags.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-3 border-t border-gray-100">
                          {formData.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl text-xs font-medium"
                            >
                              <Hash size={10} />
                              {tag}
                              <button
                                type="button"
                                onClick={() => toggleTag(tag)}
                                className="ml-0.5 text-indigo-400 hover:text-indigo-700 transition-colors"
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Media panel */}
              {viewMode === "media" && (
                <div className="space-y-4">
                  {/* Dropzone */}
                  {files.length > 0 ? (
                    <div
                      className={`bg-white rounded-2xl border border-gray-200 overflow-hidden transition-all divide-y divide-gray-100
    ${isSubmitting || isUploading ? "opacity-50 pointer-events-none" : ""}
    ${files.length >= MAX_FILES ? "opacity-40 pointer-events-none" : ""}`}
                    >
                      {/* Browse row */}
                      <div
                        {...getRootProps()}
                        className={`flex items-center gap-3 px-5 py-3.5 cursor-pointer transition-all
        ${isDragActive ? "bg-indigo-50" : "hover:bg-gray-50"}`}
                      >
                        <input
                          {...getInputProps()}
                          disabled={
                            isSubmitting ||
                            isUploading ||
                            files.length >= MAX_FILES
                          }
                        />
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors
        ${isDragActive ? "bg-indigo-100" : "bg-gray-100"}`}
                        >
                          <Upload
                            size={15}
                            className={
                              isDragActive ? "text-indigo-600" : "text-gray-400"
                            }
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-gray-700">
                            {isDragActive ? "Drop to add" : "Browse files"}
                          </p>
                          <p className="text-xs text-gray-400">
                            {files.length}/{MAX_FILES} used · {MAX_SIZE_MB} MB
                            max
                          </p>
                        </div>
                        {files.length >= MAX_FILES ? (
                          <span className="text-xs font-semibold text-gray-400 bg-gray-100 px-3 py-1 rounded-lg flex-shrink-0">
                            Limit reached
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-3 py-1 rounded-lg flex-shrink-0">
                            Browse
                          </span>
                        )}
                      </div>

                      {/* Camera rows — mobile only */}
                      {isMobile && files.length < MAX_FILES && (
                        <>
                          <button
                            type="button"
                            onClick={() => cameraPhotoRef.current?.click()}
                            disabled={isSubmitting || isUploading}
                            className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 transition-all disabled:opacity-40"
                          >
                            <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                              <Camera size={15} className="text-gray-400" />
                            </div>
                            <div className="flex-1 min-w-0 text-left">
                              <p className="text-sm font-semibold text-gray-700">
                                Take a photo
                              </p>
                              <p className="text-xs text-gray-400">
                                Opens rear camera
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-gray-400 bg-gray-100 px-3 py-1 rounded-lg flex-shrink-0">
                              Photo
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => cameraVideoRef.current?.click()}
                            disabled={isSubmitting || isUploading}
                            className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 transition-all disabled:opacity-40"
                          >
                            <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                              <Video size={15} className="text-gray-400" />
                            </div>
                            <div className="flex-1 min-w-0 text-left">
                              <p className="text-sm font-semibold text-gray-700">
                                Record a video
                              </p>
                              <p className="text-xs text-gray-400">
                                Opens rear camera
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-gray-400 bg-gray-100 px-3 py-1 rounded-lg flex-shrink-0">
                              Video
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    /* Empty state — full dropzone + camera buttons below */
                    <div className="space-y-2">
                      <div
                        {...getRootProps()}
                        className={`bg-white rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-all
        ${isDragActive ? "border-indigo-400 bg-indigo-50" : "border-gray-200 hover:border-indigo-300 hover:bg-gray-50"}
        ${isSubmitting || isUploading ? "opacity-50 pointer-events-none" : ""}`}
                      >
                        <input
                          {...getInputProps()}
                          disabled={isSubmitting || isUploading}
                        />
                        <div
                          className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4 transition-colors
        ${isDragActive ? "bg-indigo-100" : "bg-gray-100"}`}
                        >
                          <Upload
                            size={22}
                            className={
                              isDragActive ? "text-indigo-600" : "text-gray-400"
                            }
                          />
                        </div>
                        <p className="text-sm font-semibold text-gray-700 mb-1">
                          {isDragActive
                            ? "Drop files here"
                            : "Drag & drop files"}
                        </p>
                        <p className="text-xs text-gray-400">
                          or{" "}
                          <span className="text-indigo-600 font-medium">
                            browse
                          </span>{" "}
                          from your computer
                        </p>
                        <p className="text-[11px] text-gray-300 mt-3 uppercase tracking-wider font-bold">
                          JPG · PNG · GIF · WEBP · MP4 · WEBM · AVI · MOV · up
                          to {MAX_FILES} files · {MAX_SIZE_MB}MB max
                        </p>
                      </div>

                      {/* Camera options — mobile only, empty state */}
                      {isMobile && (
                        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
                          <button
                            type="button"
                            onClick={() => cameraPhotoRef.current?.click()}
                            disabled={isSubmitting || isUploading}
                            className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 transition-all disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                              <Camera size={15} className="text-gray-400" />
                            </div>
                            <div className="text-left">
                              <p className="text-sm font-semibold text-gray-700">
                                Take a photo
                              </p>
                              <p className="text-xs text-gray-400">
                                Capture directly with your camera
                              </p>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => cameraVideoRef.current?.click()}
                            disabled={isSubmitting || isUploading}
                            className="w-full flex items-center gap-3 px-5 py-3.5 hover:bg-gray-50 transition-all disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                              <Video size={15} className="text-gray-400" />
                            </div>
                            <div className="text-left">
                              <p className="text-sm font-semibold text-gray-700">
                                Record a video
                              </p>
                              <p className="text-xs text-gray-400">
                                Record directly with your camera
                              </p>
                            </div>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Files */}
                  {files.length > 0 ? (
                    <div className="space-y-3">
                      {/* Header */}
                      <div className="flex items-center justify-between px-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-gray-700">
                            {files.length} file{files.length !== 1 ? "s" : ""}
                          </span>
                          <span className="text-xs text-gray-400">
                            {files.filter((f) => f.isUploaded).length} uploaded
                          </span>
                        </div>
                        {files.some((f) => !f.isUploaded && !f.uploadError) && (
                          <Button
                            onClick={uploadFiles}
                            variant="primary"
                            size="sm"
                            disabled={isUploading || isSubmitting}
                            className="rounded-xl shadow-sm shadow-indigo-200"
                            icon={
                              isUploading ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Zap size={13} />
                              )
                            }
                          >
                            {isUploading ? "Uploading…" : "Upload All"}
                          </Button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {files.map((file, index) => (
                          <div
                            key={file.id}
                            className={`rounded-2xl border transition-all duration-200
          ${
            file.isCover
              ? "border-indigo-200 bg-gradient-to-br from-indigo-50/60 to-white shadow-sm shadow-indigo-100"
              : file.uploadError
                ? "border-red-200 bg-red-50/30"
                : "border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm"
          }`}
                          >
                            {/* Cover badge strip */}
                            {file.isCover && (
                              <div className="flex items-center gap-1.5 px-4 pt-3 pb-0">
                                <Star
                                  size={11}
                                  className="text-indigo-500 fill-indigo-500"
                                />
                                <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-500">
                                  Cover Image
                                </span>
                              </div>
                            )}

                            <div className="flex flex-col sm:flex-row items-start gap-3 p-4">
                              {/* Thumbnail - FIXED: Better video handling */}
                              <div
                                onClick={() => {
                                  const src =
                                    file.preview && file.preview.trim() !== ""
                                      ? file.preview
                                      : null;
                                  if (!src) return;
                                  setPreviewFile({
                                    src,
                                    type: file.fileType as "image" | "video",
                                    name: file.name || "Uploaded file",
                                  });
                                  setPreviewError(false);
                                }}
                                className={`relative w-full sm:w-[72px] h-48 sm:h-[72px] rounded-xl overflow-hidden bg-gray-100 flex-shrink-0 shadow-sm group ${
                                  file.preview && file.preview.trim() !== ""
                                    ? "cursor-zoom-in"
                                    : "cursor-default"
                                }`}
                              >
                                {file.fileType === "image" ? (
                                  <Image
                                    src={safeSrc(file.preview)}
                                    alt={file.name || "Image"}
                                    fill
                                    className="object-cover transition-transform duration-200 group-hover:scale-105"
                                    unoptimized
                                    sizes="(max-width: 640px) 100vw, 72px"
                                    onError={(e) => {
                                      const target =
                                        e.target as HTMLImageElement;
                                      target.src = DEFAULT_PREVIEW_IMAGE;
                                    }}
                                  />
                                ) : (
                                  // FIXED: Use VideoThumbnail component for better UX
                                  <VideoThumbnail
                                    src={file.preview}
                                    className="absolute inset-0 w-full h-full object-cover"
                                  />
                                )}
                                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-all duration-200 flex items-center justify-center">
                                  <Maximize2
                                    size={14}
                                    className="text-white opacity-0 group-hover:opacity-100 transition-opacity"
                                  />
                                </div>
                              </div>

                              {/* Content */}
                              <div className="flex-1 w-full min-w-0 space-y-2.5">
                                {/* Top row: name + status + actions */}
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {file.isUploaded ? (
                                      <CheckCircle
                                        size={13}
                                        className="text-emerald-500 flex-shrink-0"
                                      />
                                    ) : file.uploadError ? (
                                      <AlertCircle
                                        size={13}
                                        className="text-red-500 flex-shrink-0"
                                      />
                                    ) : (
                                      <AlertCircle
                                        size={13}
                                        className="text-amber-400 flex-shrink-0"
                                      />
                                    )}
                                    <p className="text-sm font-semibold text-gray-900 truncate">
                                      {file.name || "Uploaded file"}
                                    </p>
                                  </div>

                                  {/* Actions */}
                                  <div className="flex items-center gap-1.5 flex-shrink-0">
                                    {file.fileType === "image" && (
                                      <button
                                        onClick={() => setCoverImage(index)}
                                        disabled={isSubmitting}
                                        className={`text-[11px] px-2.5 py-1 rounded-lg font-semibold transition-all
                      ${
                        file.isCover
                          ? "bg-indigo-600 text-white shadow-sm shadow-indigo-200"
                          : "bg-gray-100 text-gray-500 hover:bg-indigo-50 hover:text-indigo-600 hover:border-indigo-100 border border-transparent"
                      }`}
                                      >
                                        {file.isCover ? "✓ Cover" : "Set Cover"}
                                      </button>
                                    )}
                                    {file.uploadError && !file.isUploaded && (
                                      <button
                                        onClick={() =>
                                          retryFailedUpload(file.id)
                                        }
                                        disabled={isSubmitting || isUploading}
                                        className="p-1.5 text-amber-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                                        title="Retry upload"
                                      >
                                        <RefreshCw size={16} />
                                      </button>
                                    )}
                                    <button
                                      onClick={() => removeFile(index)}
                                      disabled={isSubmitting}
                                      className="p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                    >
                                      <Trash2 size={18} />
                                    </button>
                                  </div>
                                </div>

                                {/* Upload progress */}
                                {!file.isUploaded &&
                                  !file.uploadError &&
                                  isUploading && (
                                    <div className="space-y-1">
                                      <div className="flex justify-between text-[10px] font-medium text-gray-400">
                                        <span className="flex items-center gap-1">
                                          <Loader2
                                            size={9}
                                            className="animate-spin"
                                          />
                                          Uploading
                                        </span>
                                        <span className="tabular-nums text-indigo-500">
                                          {file.uploadProgress}%
                                        </span>
                                      </div>
                                      <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-gradient-to-r from-indigo-500 to-indigo-400 rounded-full transition-all duration-300"
                                          style={{
                                            width: `${file.uploadProgress}%`,
                                          }}
                                        />
                                      </div>
                                    </div>
                                  )}

                                {/* Error message */}
                                {file.uploadError && !file.isUploaded && (
                                  <div className="text-xs text-red-600 bg-red-50 px-2 py-1.5 rounded-lg">
                                    Error: {file.uploadError}
                                  </div>
                                )}

                                {/* Description */}
                                <textarea
                                  ref={(el) => {
                                    if (!el) return;
                                    el.style.height = "auto";
                                    el.style.height = `${el.scrollHeight}px`;
                                  }}
                                  value={file.description}
                                  onChange={(e) => {
                                    updateFileDescription(
                                      index,
                                      e.target.value,
                                    );
                                    e.target.style.height = "auto";
                                    e.target.style.height = `${e.target.scrollHeight}px`;
                                  }}
                                  placeholder="Add a description for this file…"
                                  disabled={isSubmitting}
                                  rows={2}
                                  className="w-full text-sm px-3 py-2.5 border border-gray-200 bg-gray-50 focus:bg-white rounded-xl outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-400 resize-none transition-all placeholder-gray-300 text-gray-700 overflow-hidden"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-dashed border-gray-200 p-12 text-center space-y-3">
                      <div className="w-12 h-12 bg-gray-50 rounded-2xl flex items-center justify-center mx-auto">
                        <ImageIcon size={22} className="text-gray-300" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-gray-700">
                          No media files
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">
                          Use the dropzone above to add images or videos
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right column (1/3) */}
            <div className="space-y-4">
              {/* Visibility */}
              <VisibilityPanel
                visibility={formData.visibility}
                isDraft={formData.isDraft}
                isSubmitting={isSubmitting}
                currVisibility={post.visibility}
                postIsDraft={post.isDraft}
                onChange={(vis, draft) =>
                  setFormData((prev) => ({
                    ...prev,
                    visibility: vis,
                    isDraft: draft,
                  }))
                }
              />
              <div className="space-y-3">
                {/* Save */}
                <Button
                  onClick={handleSubmit}
                  variant="primary"
                  className="w-full rounded-xl shadow-sm shadow-indigo-200"
                  disabled={isSubmitting}
                  icon={
                    isSubmitting ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Save size={14} />
                    )
                  }
                >
                  {isSubmitting ? "Saving…" : "Save Changes"}
                </Button>
                {/* Delete */}
                <button
                  onClick={() => setIsDeleteModalOpen(true)}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-red-200 text-red-500 text-sm font-semibold hover:bg-red-50 hover:border-red-300 hover:text-red-600 transition-all"
                >
                  <Trash2 size={14} /> Delete Post
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Delete modal  */}
      <DeleteModal
        label="Post"
        isOpen={isDeleteModalOpen}
        isDeleting={isDeleting}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={handleDelete}
      />

      <MediaPreviewModal
        file={previewFile}
        hasError={previewError}
        onClose={() => setPreviewFile(null)}
        onRetry={() => setPreviewError(false)}
      />
      {pendingConfirm && (
        <div className="fixed inset-0 bg-black/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-xl max-w-sm w-full mx-auto overflow-hidden">
            <div className="p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-50 flex items-center justify-center flex-shrink-0">
                  <AlertCircle size={18} className="text-amber-500" />
                </div>
                <div>
                  <p className="text-base font-extrabold text-gray-900">
                    Unsaved files
                  </p>
                  <p className="text-xs text-gray-400">
                    {pendingConfirm.count} file
                    {pendingConfirm.count !== 1 ? "s" : ""} not yet uploaded
                  </p>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
                <p className="text-sm text-amber-700 font-medium">
                  Would you like to upload {pendingConfirm.count} pending file
                  {pendingConfirm.count !== 1 ? "s" : ""} before saving?
                </p>
              </div>

              <div className="flex gap-3">
                <Button
                  onClick={() => {
                    pendingConfirm.resolve(false);
                    setPendingConfirm(null);
                  }}
                  variant="outline"
                  className="flex-1 rounded-xl"
                >
                  Cancel
                </Button>
                <button
                  onClick={() => {
                    pendingConfirm.resolve(true);
                    setPendingConfirm(null);
                  }}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  <Upload size={13} /> Upload & Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EditPostForm;
