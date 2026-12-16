"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { compressImage } from "@/lib/media/compress-image";
import { baseMime, checkFile, extFor, kindOf, mediaPath, type MediaType, type UploadError } from "@/lib/orders/upload-rules";
import { createClient } from "@/lib/supabase/client";

export type UploadItem = {
  localId: string;
  type: MediaType;
  status: "uploading" | "done" | "error";
  error?: UploadError | "uploadFailed" | "imageUnreadable";
  path?: string;
  previewUrl?: string;
  // Set when the item is attached to an order (edit page).
  mediaId?: string;
};

type Options = {
  boutiqueId: string;
  getOrderId: () => string;
  // Edit page: attach right after upload. Return the order_media id, or null on failure.
  onUploaded?: (item: { type: MediaType; path: string }) => Promise<string | null>;
};

// Uploads go straight from the browser to the private bucket with the owner's
// session (storage policy order_media_insert). Photos are compressed first.
export function useMediaUploads({ boutiqueId, getOrderId, onUploaded }: Options) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const previews = useRef<string[]>([]);

  useEffect(() => {
    const list = previews.current;
    return () => list.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const patch = useCallback((localId: string, p: Partial<UploadItem>) => {
    setItems((list) => list.map((i) => (i.localId === localId ? { ...i, ...p } : i)));
  }, []);

  const add = useCallback(
    async (type: MediaType, file: Blob) => {
      const localId = crypto.randomUUID();
      const kind = kindOf(type);
      setItems((list) => [...list, { localId, type, status: "uploading" }]);

      let blob: Blob = file;
      if (kind === "image") {
        if (!file.type.startsWith("image/")) return patch(localId, { status: "error", error: "fileType" });
        try {
          blob = await compressImage(file);
        } catch {
          return patch(localId, { status: "error", error: "imageUnreadable" });
        }
      }
      const mime = baseMime(blob.type);
      const problem = checkFile(kind, { type: mime, size: blob.size });
      const ext = extFor(kind, mime);
      if (problem || !ext) return patch(localId, { status: "error", error: problem ?? "fileType" });

      const path = mediaPath(boutiqueId, getOrderId(), ext);
      const previewUrl = URL.createObjectURL(blob);
      previews.current.push(previewUrl);
      patch(localId, { path, previewUrl });

      const { error } = await createClient()
        .storage.from("order-media")
        .upload(path, blob, { contentType: mime, upsert: false, cacheControl: "3600" });
      if (error) return patch(localId, { status: "error", error: "uploadFailed" });

      if (onUploaded) {
        const mediaId = await onUploaded({ type, path });
        if (!mediaId) return patch(localId, { status: "error", error: "uploadFailed" });
        return patch(localId, { status: "done", mediaId });
      }
      patch(localId, { status: "done" });
    },
    [boutiqueId, getOrderId, onUploaded, patch],
  );

  const drop = useCallback((localId: string) => setItems((list) => list.filter((i) => i.localId !== localId)), []);

  return { items, add, drop, patch };
}
