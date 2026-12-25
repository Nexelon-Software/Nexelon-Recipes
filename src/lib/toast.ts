import { toast as sonner, type ExternalToast } from "sonner";

type ToastOptions = Omit<ExternalToast, "duration" | "cancel">;

// Pass the ID returned by loading to a result method to replace the same toast.
export const toast = {
  loading: sonner.loading,
  success: (message: string, options?: ToastOptions) =>
    sonner.success(message, { ...options, duration: 4000 }),
  info: (message: string, options?: ToastOptions) =>
    sonner.info(message, { ...options, duration: 4000 }),
  warning: (message: string, options?: ToastOptions) =>
    sonner.warning(message, { ...options, duration: Infinity }),
  error: (message: string, options?: ToastOptions) =>
    sonner.error(message, { ...options, duration: Infinity }),
};
