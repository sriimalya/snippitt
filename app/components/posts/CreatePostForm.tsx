"use client";

import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useDropzone } from "react-dropzone";
import Image from "next/image";
import { createPost } from "@/actions/posts/createPost";
import { getTags } from "@/actions/tags";
import { generatePresignedUrlAction } from "@/actions/upload";
import { Category, Visibility } from "@/app/generated/prisma/enums";
import { POST_LIMITS } from "@/schemas/post";
import { stripHtmlToText } from "@/lib/richtext-utils";
import Button from "@/app/components/Button";
import { MediaPreviewModal } from "./MediaPreviewModal";
import { RichTextEditor } from "../general/RichTextEditor";
import {
  ArrowLeft,
  ArrowRight,
  Search,
  X,
  ChevronDown,
  Hash,
  Tag,
  Loader2,
  Upload,
  Image as ImageIcon,
  Video,
  Camera,
  AlertCircle,
  Trash2,
  Star,
  Globe,
  Users,
  Lock,
  SlidersHorizontal,
  Save,
  RotateCcw,
  Play,
} from "lucide-react";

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
  uploadError?: string;
  retryCount: number;
}

const MAX_SIZE_MB = 10;
const MAX_FILES = POST_LIMITS.IMAGES_MAX;
const MAX_TAGS = POST_LIMITS.TAGS_MAX;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

const VISIBILITY_OPTIONS: {
  vis: Visibility;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  badgeClass: string;
}[] = [
  {
    vis: Visibility.PUBLIC,
    label: "Public",
    icon: Globe,
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  {
    vis: Visibility.FOLLOWERS,
    label: "Followers",
    icon: Users,
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  {
    vis: Visibility.PRIVATE,
    label: "Private",
    icon: Lock,
    badgeClass: "bg-gray-100 text-gray-700 border-gray-200",
  },
];

const inputBase =
  "w-full px-4 py-3 rounded-xl border bg-gray-50 focus:bg-white text-sm text-gray-900 placeholder-gray-400 outline-none transition-all";

const inputClass = (hasError: boolean) =>
  `${inputBase} focus:ring-2 ${
    hasError
      ? "border-red-300 focus:border-red-400 focus:ring-red-100"
      : "border-gray-200 hover:border-indigo-200 focus:border-indigo-500 focus:ring-indigo-100"
  }`;

const CreatePostForm = () => {
  const router = useRouter();

  const [formData, setFormData] = useState({
    title: "",
    description: "",
    category: "" as Category | "",
    tags: [] as string[],
    visibility: Visibility.PUBLIC as Visibility,
  });

  const [showOptions, setShowOptions] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<"publish" | "draft">(
    "publish",
  );
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [titleError, setTitleError] = useState("");
  const [tagSearch, setTagSearch] = useState("");
  const [dbTags, setDbTags] = useState<string[]>([]);
  const [isMobile, setIsMobile] = useState(false);
  const [previewFile, setPreviewFile] = useState<{
    src: string;
    type: "image" | "video";
    name: string;
  } | null>(null);
  const [previewError, setPreviewError] = useState(false);

  // Media States
  const [files, setFiles] = useState<FileWithMetadata[]>([]);
  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLInputElement>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeUploadsRef = useRef<Map<string, Promise<FileWithMetadata | null>>>(
    new Map(),
  );
  const filesRef = useRef(files);

  useEffect(() => {
    setIsMobile(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
  }, []);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    getTags().then((res) => {
      if (res.success && res.data) setDbTags(res.data);
    });
  }, []);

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
      abortControllersRef.current.forEach((controller) => controller.abort());
      filesRef.current.forEach((f) => {
        if (f.preview.startsWith("blob:")) URL.revokeObjectURL(f.preview);
      });
    };
  }, []);

  const tagOptions = useMemo(() => {
    const map = new Map<string, string>();
    dbTags.forEach((t) => {
      map.set(t.toLowerCase(), t.charAt(0).toUpperCase() + t.slice(1));
    });
    return Array.from(map.values());
  }, [dbTags]);

  const filteredTags = useMemo(() => {
    if (!tagSearch.trim()) return tagOptions;
    return tagOptions.filter((t) =>
      t.toLowerCase().includes(tagSearch.toLowerCase()),
    );
  }, [tagOptions, tagSearch]);

  const detectFileType = useCallback(
    (file: File): "image" | "video" =>
      file.type.startsWith("image/") ? "image" : "video",
    [],
  );

  const uploadSingleFile = useCallback(
    async (fd: FileWithMetadata, retryAttempt = 0): Promise<FileWithMetadata> => {
      const abortController = new AbortController();
      abortControllersRef.current.set(fd.id, abortController);
      try {
        const r = await generatePresignedUrlAction({
          fileName: fd.file!.name,
          fileType: fd.file!.type,
          fileSize: fd.file!.size,
        });
        if (!r.success || !r.data)
          throw new Error(r.message || "Failed to get upload URL");
        const { uploadUrl, key, fileUrl } = r.data;
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", uploadUrl, true);
          xhr.setRequestHeader("Content-Type", fd.file!.type);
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
            if (xhr.status === 200) resolve();
            else reject(new Error(`Upload failed with status ${xhr.status}`));
          };
          xhr.onerror = () => reject(new Error("Network error"));
          xhr.ontimeout = () => reject(new Error("Upload timeout"));
          abortController.signal.addEventListener("abort", () => {
            xhr.abort();
            reject(new Error("Upload cancelled"));
          });
          xhr.send(fd.file!);
        });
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
        if (error.message === "Upload cancelled") throw error;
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
      for (let attempt = fd.retryCount; attempt < MAX_RETRIES; attempt++) {
        try {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === fd.id ? { ...f, retryCount: attempt, uploadError: undefined } : f,
            ),
          );
          return await uploadSingleFile(fd, attempt);
        } catch (error: any) {
          lastError = error;
          if (error.message === "Upload cancelled") throw error;
          if (attempt < MAX_RETRIES - 1) {
            await new Promise((resolve) =>
              setTimeout(resolve, RETRY_DELAY_MS * Math.pow(2, attempt)),
            );
          }
        }
      }
      throw new Error(lastError?.message || `Failed to upload ${fd.name}`);
    },
    [uploadSingleFile],
  );

  const startBackgroundUpload = useCallback(
    (fd: FileWithMetadata): Promise<FileWithMetadata | null> => {
      const promise = uploadWithRetry(fd)
        .then((uploaded) => {
          setFiles((prev) =>
            prev.map((f) => (f.id === fd.id ? uploaded : f)),
          );
          return uploaded;
        })
        .catch((err: any) => {
          if (err?.message !== "Upload cancelled") {
            setFiles((prev) =>
              prev.map((f) =>
                f.id === fd.id
                  ? {
                      ...f,
                      uploadError: err?.message || "Upload failed",
                      uploadProgress: 0,
                    }
                  : f,
              ),
            );
          }
          return null;
        })
        .finally(() => {
          activeUploadsRef.current.delete(fd.id);
        });

      activeUploadsRef.current.set(fd.id, promise);
      return promise;
    },
    [uploadWithRetry],
  );

  const appendAcceptedFiles = useCallback(
    (accepted: File[]) => {
      if (!accepted.length) return;
      const currentFiles = filesRef.current;
      if (currentFiles.length + accepted.length > MAX_FILES) {
        toast.error(`Maximum ${MAX_FILES} files allowed`);
        return;
      }

      const hasExistingCover = currentFiles.some((f) => f.isCover);
      let assignedCover = hasExistingCover;
      const newFiles: FileWithMetadata[] = accepted.map((f) => {
        const type = detectFileType(f);
        const shouldBeCover = !assignedCover && type === "image";
        if (shouldBeCover) assignedCover = true;
        return {
          id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
          name: f.name,
          file: f,
          preview: URL.createObjectURL(f),
          description: "",
          uploadProgress: 0,
          isUploaded: false,
          isCover: shouldBeCover,
          fileType: type,
          retryCount: 0,
        };
      });

      setFiles((prev) => [...prev, ...newFiles]);
      newFiles.forEach((nf) => {
        startBackgroundUpload(nf);
      });
    },
    [detectFileType, startBackgroundUpload],
  );

  const onDrop = useCallback(
    (accepted: File[], rejected: any[]) => {
      if (rejected.length > 0) {
        rejected.forEach(({ file, errors }) => {
          errors.forEach((err: any) => {
            if (err.code === "file-too-large")
              toast.error(`"${file.name}" is too large. Max ${MAX_SIZE_MB}MB`);
            if (err.code === "file-invalid-type")
              toast.error(`"${file.name}" is an unsupported file type`);
          });
        });
      }
      appendAcceptedFiles(accepted);
    },
    [appendAcceptedFiles],
  );

  const handleCameraCapture = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.files?.length) return;
      const accepted: File[] = [];
      Array.from(e.target.files).forEach((file) => {
        if (file.size > MAX_SIZE_MB * 1024 * 1024) {
          toast.error(`"${file.name}" is too large. Max ${MAX_SIZE_MB}MB`);
          return;
        }
        if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
          toast.error(`"${file.name}" is an unsupported file type`);
          return;
        }
        accepted.push(file);
      });
      appendAcceptedFiles(accepted);
      e.target.value = "";
    },
    [appendAcceptedFiles],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    disabled: isSubmitting,
    accept: {
      "image/jpeg": [".jpeg", ".jpg"],
      "image/png": [".png"],
      "image/gif": [".gif"],
      "image/webp": [".webp"],
      "video/mp4": [".mp4"],
      "video/webm": [".webm"],
      "video/quicktime": [".mov"],
    },
    multiple: true,
    maxSize: MAX_SIZE_MB * 1024 * 1024,
  });

  const submitPost = async (asDraft: boolean) => {
    const trimmedTitle = formData.title.trim();
    if (!trimmedTitle) {
      setTitleError("Title is required");
      toast.error("Please add a title for your post");
      return;
    }

    if (
      stripHtmlToText(formData.description).length >
      POST_LIMITS.DESCRIPTION_TEXT_MAX
    ) {
      toast.error(
        `Notes must be ${POST_LIMITS.DESCRIPTION_TEXT_MAX.toLocaleString()} characters or fewer`,
      );
      return;
    }

    setSubmittingMode(asDraft ? "draft" : "publish");
    setIsSubmitting(true);

    // Wait for any background uploads that are still in flight
    const inFlight = Array.from(activeUploadsRef.current.values());
    let resolvedInFlight: FileWithMetadata[] = [];
    if (inFlight.length > 0) {
      const results = await Promise.all(inFlight);
      resolvedInFlight = results.filter(
        (r): r is FileWithMetadata => r !== null,
      );
    }

    let finalFiles = filesRef.current.map(
      (f) => resolvedInFlight.find((r) => r.id === f.id) || f,
    );

    const failedOrPending = finalFiles.filter(
      (f) => !f.isUploaded && f.file !== null,
    );

    if (failedOrPending.length > 0) {
      toast.error("Some files failed to upload. Please remove or retry them.");
      setIsSubmitting(false);
      return;
    }

    try {
      const payload = {
        title: trimmedTitle,
        description: formData.description.trim(),
        category: formData.category || Category.OTHER,
        tags: formData.tags,
        visibility: asDraft ? Visibility.PRIVATE : formData.visibility,
        isDraft: asDraft,
        images: finalFiles
          .filter((f) => Boolean(f.s3Url))
          .map((f) => ({
            url: f.s3Url!,
            description: f.description.trim(),
            isCover: f.isCover,
          })),
      };

      const res = await createPost(payload);
      if (res.success && res.data?.id) {
        setIsSubmitting(false);
        setIsRedirecting(true);
        toast.success(
          asDraft ? "Saved as draft!" : "Post published successfully!",
        );
        const target = asDraft
          ? `/posts/${res.data.id}/edit`
          : `/posts/${res.data.id}`;
        setTimeout(() => router.push(target), 200);
      } else {
        toast.error(res.message || "Failed to create post");
        setIsSubmitting(false);
        setIsRedirecting(false);
      }
    } catch {
      toast.error("An unexpected error occurred");
      setIsSubmitting(false);
      setIsRedirecting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitPost(false);
  };

  const toggleTag = useCallback((tag: string) => {
    const normalizedTag = tag.trim();
    if (!normalizedTag) return;

    setFormData((prev) => {
      const exists = prev.tags.some(
        (t) => t.toLowerCase() === normalizedTag.toLowerCase(),
      );
      if (exists) {
        return {
          ...prev,
          tags: prev.tags.filter(
            (t) => t.toLowerCase() !== normalizedTag.toLowerCase(),
          ),
        };
      }
      if (prev.tags.length >= MAX_TAGS) {
        toast.error(`Maximum ${MAX_TAGS} tags allowed`);
        return prev;
      }
      return { ...prev, tags: [...prev.tags, normalizedTag] };
    });
  }, []);

  const setCoverFile = (id: string) => {
    setFiles((prev) =>
      prev.map((f) => ({
        ...f,
        isCover: f.id === id && f.fileType === "image",
      })),
    );
  };

  const updateFileDescription = (id: string, description: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, description } : f)),
    );
  };

  const removeFile = (id: string) => {
    const fileToRemove = files.find((f) => f.id === id);
    if (fileToRemove?.preview.startsWith("blob:")) {
      URL.revokeObjectURL(fileToRemove.preview);
    }

    if (abortControllersRef.current.has(id)) {
      abortControllersRef.current.get(id)?.abort();
      abortControllersRef.current.delete(id);
    }
    activeUploadsRef.current.delete(id);

    setFiles((prev) => {
      const newFiles = prev.filter((f) => f.id !== id);
      if (fileToRemove?.isCover && newFiles.length > 0) {
        const firstImageIndex = newFiles.findIndex(
          (f) => f.fileType === "image",
        );
        if (firstImageIndex !== -1) {
          newFiles[firstImageIndex] = {
            ...newFiles[firstImageIndex],
            isCover: true,
          };
        }
      }
      return newFiles;
    });
  };

  const retrySingleFile = async (id: string) => {
    const target = files.find((f) => f.id === id);
    if (!target || !target.file) return;
    const resetFile = { ...target, retryCount: 0, uploadError: undefined };
    setFiles((prev) => prev.map((f) => (f.id === id ? resetFile : f)));
    const uploaded = await startBackgroundUpload(resetFile);
    if (uploaded) {
      toast.success(`"${target.name}" uploaded`);
    } else {
      toast.error(`Failed to upload "${target.name}"`);
    }
  };

  const currentVisibility =
    VISIBILITY_OPTIONS.find((v) => v.vis === formData.visibility) ??
    VISIBILITY_OPTIONS[0];
  const CurrentVisIcon = currentVisibility.icon;

  return (
    <>
      <MediaPreviewModal
        file={previewFile}
        hasError={previewError}
        onClose={() => {
          setPreviewFile(null);
          setPreviewError(false);
        }}
        onRetry={() => setPreviewError(false)}
      />

      {/* Hidden native camera inputs */}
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

      {(isSubmitting || isRedirecting) && (
        <div className="fixed inset-0 bg-black/10 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl border border-gray-100 shadow-xl p-8 max-w-xs w-full mx-4 text-center space-y-3">
            <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto" />
            <div>
              <p className="text-sm font-bold text-gray-900">
                {isRedirecting
                  ? "Finishing up"
                  : submittingMode === "draft"
                    ? "Saving draft..."
                    : "Publishing your post..."}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {isRedirecting
                  ? "Taking you there..."
                  : files.some((f) => !f.isUploaded)
                    ? "Uploading media..."
                    : "Just a moment..."}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="min-h-screen bg-gray-50 py-8 sm:py-12 px-4">
        <div className="mx-auto max-w-2xl space-y-6">
          <header>
            <button
              type="button"
              onClick={() => router.back()}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-indigo-600 transition-colors mb-4 group"
            >
              <ArrowLeft
                size={15}
                className="group-hover:-translate-x-0.5 transition-transform"
              />
              Back
            </button>

            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-gray-900">
                Create Post
              </h1>
              <p className="text-sm text-gray-500">
                Capture a moment, write a quick thought, or share both. Only a
                title is required.
              </p>
            </div>
          </header>

          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="h-1 bg-gray-100">
              <div className="h-full bg-gradient-to-r from-indigo-500 to-indigo-300" />
            </div>

            <form onSubmit={handleSubmit} className="divide-y divide-gray-100">
              {/* 1. Capture & Media First */}
              <div className="p-5 sm:p-8 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ImageIcon size={15} className="text-indigo-500" />
                    <span className="text-sm font-semibold text-gray-900">
                      Capture or Upload Media
                    </span>
                    <span className="text-xs text-gray-400 font-normal">
                      (Optional)
                    </span>
                  </div>
                  {files.length > 0 && (
                    <span className="text-xs font-medium text-gray-500 tabular-nums">
                      {files.length}/{MAX_FILES}
                    </span>
                  )}
                </div>

                {/* Quick camera capture buttons on mobile */}
                {isMobile && files.length < MAX_FILES && (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => cameraPhotoRef.current?.click()}
                      disabled={isSubmitting}
                      className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-100 hover:bg-indigo-100 font-semibold text-sm transition-colors active:scale-[0.99] disabled:opacity-50"
                    >
                      <Camera size={16} />
                      Take Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraVideoRef.current?.click()}
                      disabled={isSubmitting}
                      className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gray-100 text-gray-800 border border-gray-200 hover:bg-gray-200 font-semibold text-sm transition-colors active:scale-[0.99] disabled:opacity-50"
                    >
                      <Video size={16} />
                      Record Video
                    </button>
                  </div>
                )}

                {files.length < MAX_FILES && (
                  <div
                    {...getRootProps()}
                    className={`border-2 border-dashed rounded-xl p-5 sm:p-6 text-center cursor-pointer transition-colors ${
                      isDragActive
                        ? "border-indigo-400 bg-indigo-50"
                        : "border-gray-200 hover:border-indigo-300 hover:bg-gray-50/80"
                    }`}
                  >
                    <input {...getInputProps()} />
                    <Upload size={20} className="mx-auto text-gray-400 mb-1.5" />
                    <p className="text-sm font-medium text-gray-800">
                      {isMobile
                        ? "Choose photos or videos from library"
                        : "Drag & drop photos or videos, or click to browse"}
                    </p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Images & videos up to {MAX_SIZE_MB}MB each (max{" "}
                      {MAX_FILES})
                    </p>
                  </div>
                )}

                {files.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {files.map((file) => (
                      <div
                        key={file.id}
                        className="rounded-xl overflow-hidden border border-gray-200 bg-gray-50 flex flex-col"
                      >
                        <div
                          onClick={() => {
                            if (file.uploadError) return;
                            setPreviewError(false);
                            setPreviewFile({
                              src: file.preview,
                              type: file.fileType,
                              name: file.name,
                            });
                          }}
                          className="relative aspect-video bg-gray-100 group cursor-pointer"
                        >
                          {file.fileType === "image" ? (
                            <Image
                              src={file.preview}
                              alt={file.name}
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          ) : (
                            <>
                              <video
                                src={file.preview}
                                muted
                                playsInline
                                preload="metadata"
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-black/55 text-white text-[10px] font-semibold uppercase tracking-wide pointer-events-none">
                                <Video size={10} />
                                Video
                              </span>
                              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                <div className="w-10 h-10 rounded-full bg-black/55 group-hover:bg-black/70 text-white flex items-center justify-center transition-colors shadow-sm">
                                  <Play size={16} className="fill-white ml-0.5" />
                                </div>
                              </div>
                            </>
                          )}

                          {/* Cover badge / toggle for images */}
                          {file.fileType === "image" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCoverFile(file.id);
                              }}
                              className={`absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all z-10 ${
                                file.isCover
                                  ? "bg-indigo-600 text-white shadow-sm"
                                  : "bg-black/50 text-white hover:bg-black/70"
                              }`}
                            >
                              <Star
                                size={11}
                                className={file.isCover ? "fill-white" : ""}
                              />
                              {file.isCover ? "Cover" : "Set cover"}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeFile(file.id);
                            }}
                            disabled={isSubmitting}
                            aria-label={`Remove ${file.name}`}
                            className="absolute top-2 right-2 p-1.5 bg-black/55 hover:bg-red-600 text-white rounded-lg transition-colors z-10 disabled:opacity-50"
                          >
                            <Trash2 size={13} />
                          </button>

                          {!file.isUploaded && !file.uploadError && (
                            <>
                              <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10px] font-semibold tabular-nums pointer-events-none">
                                Uploading {file.uploadProgress}%
                              </span>
                              <div className="absolute inset-x-0 bottom-0 h-1.5 bg-gray-200">
                                <div
                                  className="h-full bg-indigo-600 transition-all"
                                  style={{ width: `${file.uploadProgress}%` }}
                                />
                              </div>
                            </>
                          )}

                          {file.uploadError && (
                            <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-2 p-2 text-center">
                              <AlertCircle
                                size={20}
                                className="text-red-400"
                              />
                              <span className="text-xs text-white font-medium">
                                {file.uploadError}
                              </span>
                              <button
                                type="button"
                                onClick={() => retrySingleFile(file.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-gray-900 text-xs font-semibold hover:bg-gray-100"
                              >
                                <RotateCcw size={11} />
                                Retry
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="p-2.5 bg-white border-t border-gray-100">
                          <input
                            type="text"
                            value={file.description}
                            disabled={isSubmitting}
                            onChange={(e) =>
                              updateFileDescription(
                                file.id,
                                e.target.value.slice(
                                  0,
                                  POST_LIMITS.IMAGE_DESCRIPTION_MAX,
                                ),
                              )
                            }
                            placeholder="Add a caption (optional)…"
                            className="w-full text-xs text-gray-700 placeholder-gray-400 bg-transparent outline-none"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Title (Required) & Notes/Description (Optional) */}
              <div className="p-5 sm:p-8 space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <label className="text-sm font-semibold text-gray-900">
                      Title <span className="text-red-500">*</span>
                    </label>
                    <span className="text-xs text-gray-400 tabular-nums">
                      {formData.title.length}/{POST_LIMITS.TITLE_MAX}
                    </span>
                  </div>
                  <div className="relative group">
                    <input
                      type="text"
                      value={formData.title}
                      disabled={isSubmitting}
                      onChange={(e) => {
                        setFormData({
                          ...formData,
                          title: e.target.value.slice(0, POST_LIMITS.TITLE_MAX),
                        });
                        if (titleError) setTitleError("");
                      }}
                      placeholder="Give your post a title…"
                      className={inputClass(!!titleError)}
                    />
                    {formData.title && (
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, title: "" })}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-gray-300 hover:text-gray-500 transition-colors opacity-0 group-focus-within:opacity-100"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  {titleError && (
                    <p className="flex items-center gap-1.5 text-xs text-red-600 font-medium">
                      <span className="w-1 h-1 rounded-full bg-red-500 inline-block flex-shrink-0" />
                      {titleError}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <label className="text-sm font-semibold text-gray-900">
                      Notes{" "}
                      <span className="text-xs text-gray-400 font-normal">
                        (Optional)
                      </span>
                    </label>
                  </div>
                  <RichTextEditor
                    value={formData.description}
                    disabled={isSubmitting}
                    maxLength={POST_LIMITS.DESCRIPTION_TEXT_MAX}
                    onChange={(html) =>
                      setFormData((prev) => ({ ...prev, description: html }))
                    }
                    placeholder="Write about it if you want — thoughts, quotes, context…"
                  />
                </div>
              </div>

              {/* 3. Optional Details (Collapsible: Category, Tags, Visibility) */}
              <div className="bg-gray-50/60">
                <button
                  type="button"
                  aria-expanded={showOptions}
                  onClick={() => setShowOptions((prev) => !prev)}
                  className="w-full px-5 sm:px-8 py-4 flex items-center justify-between text-left hover:bg-gray-100/60 transition-colors gap-3"
                >
                  <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                    <SlidersHorizontal size={15} className="text-gray-500 flex-shrink-0" />
                    <span className="text-sm font-semibold text-gray-800">
                      More options
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${currentVisibility.badgeClass}`}
                    >
                      <CurrentVisIcon size={11} />
                      {currentVisibility.label}
                    </span>
                    <span className="text-xs text-gray-400">
                      (Category, tags — optional)
                    </span>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`text-gray-400 transition-transform flex-shrink-0 ${
                      showOptions ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {showOptions && (
                  <div className="px-5 sm:px-8 pb-6 pt-2 space-y-6 border-t border-gray-100">
                    {/* Visibility */}
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-gray-900">
                        Visibility
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {VISIBILITY_OPTIONS.map(
                          ({ vis, label, icon: Icon }) => {
                            const active = formData.visibility === vis;
                            return (
                              <button
                                key={vis}
                                type="button"
                                disabled={isSubmitting}
                                onClick={() =>
                                  setFormData((prev) => ({
                                    ...prev,
                                    visibility: vis,
                                  }))
                                }
                                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all ${
                                  active
                                    ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                    : "bg-white text-gray-600 border-gray-200 hover:border-gray-300"
                                }`}
                              >
                                <Icon size={14} />
                                {label}
                              </button>
                            );
                          },
                        )}
                      </div>
                    </div>

                    {/* Category */}
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-gray-900">
                        Category{" "}
                        <span className="text-xs text-gray-400 font-normal">
                          (Defaults to OTHER)
                        </span>
                      </label>
                      <div className="relative">
                        <select
                          value={formData.category}
                          disabled={isSubmitting}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              category: e.target.value as Category | "",
                            })
                          }
                          className={`${inputClass(false)} appearance-none pr-10 cursor-pointer bg-white`}
                        >
                          <option value="">None (Default: OTHER)</option>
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
                    </div>

                    {/* Tags */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Tag size={14} className="text-gray-400" />
                          <span className="text-sm font-semibold text-gray-900">
                            Tags
                          </span>
                          {formData.tags.length > 0 && (
                            <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                              {formData.tags.length}/{MAX_TAGS}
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

                      <div className="relative">
                        <Search
                          size={14}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                        />
                        <input
                          type="text"
                          value={tagSearch}
                          disabled={isSubmitting}
                          onChange={(e) => setTagSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (
                              (e.key === "Enter" || e.key === ",") &&
                              tagSearch.trim()
                            ) {
                              e.preventDefault();
                              toggleTag(tagSearch.trim());
                              setTagSearch("");
                            }
                          }}
                          placeholder="Type a tag and press Enter or comma…"
                          className="w-full pl-9 pr-9 py-2.5 bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 transition-all"
                        />
                        {tagSearch && (
                          <button
                            type="button"
                            onClick={() => setTagSearch("")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>

                      {tagSearch.trim() && (
                        <div className="flex flex-wrap gap-2">
                          {filteredTags
                            .filter(
                              (t) =>
                                !formData.tags.some(
                                  (selected) =>
                                    selected.toLowerCase() === t.toLowerCase(),
                                ),
                            )
                            .slice(0, 5)
                            .map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  toggleTag(t);
                                  setTagSearch("");
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-gray-600 border border-gray-200 hover:border-indigo-200 hover:text-indigo-600 hover:bg-indigo-50 text-xs font-medium transition-all"
                              >
                                <Hash size={10} className="opacity-60" />
                                {t}
                              </button>
                            ))}

                          {!filteredTags.some(
                            (t) =>
                              t.toLowerCase() ===
                              tagSearch.trim().toLowerCase(),
                          ) && (
                            <span className="text-xs text-gray-400 py-1.5 flex items-center">
                              Press Enter to add &quot;{tagSearch.trim()}&quot;
                            </span>
                          )}
                        </div>
                      )}

                      {formData.tags.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-2">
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
                )}
              </div>

              {/* Footer */}
              <div className="px-5 sm:px-8 py-5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={isSubmitting}
                  onClick={() => submitPost(true)}
                  className="flex items-center justify-center gap-2 rounded-xl whitespace-nowrap"
                >
                  <Save size={15} />
                  Save as Draft
                </Button>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={isSubmitting}
                  className="flex items-center justify-center gap-2 min-w-[160px] rounded-xl shadow-sm shadow-indigo-200 whitespace-nowrap"
                >
                  {isSubmitting && submittingMode === "publish" ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      Publishing…
                    </>
                  ) : (
                    <>
                      Publish Post
                      <ArrowRight size={15} />
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </>
  );
};

export default CreatePostForm;
