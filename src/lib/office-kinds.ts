/** Kinds of non-visit work a rep can log (`icon` is a components/Icon name). */
export const OFFICE_KINDS: Record<string, { label: string; icon: string }> = {
  office: { label: "عمل مكتبي", icon: "work" },
  meeting: { label: "اجتماع", icon: "reps" },
  training: { label: "تدريب", icon: "library" },
  delivery: { label: "تسليم / مخزن", icon: "products" },
  errand: { label: "مشوار إداري", icon: "file" },
  other: { label: "أخرى", icon: "pen" },
};
/** A field day is 8 hours; office time beyond that still counts as a full day. */
export const DAY_MIN = 480;
