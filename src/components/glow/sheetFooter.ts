/**
 * On a phone, pins a form's status line and buttons to the bottom of the sheet
 * (RightPanel's SheetDialog), so Save is on screen however long the form is.
 * The negative margins cover the sheet's own padding. No effect from 640px up,
 * beyond the form's usual gap.
 */
export const SHEET_FOOTER =
  "flex flex-col gap-3.5 max-sm:sticky max-sm:bottom-0 max-sm:z-[1] max-sm:-mx-4 max-sm:mb-[calc(-1*var(--sheet-pad,0px))] max-sm:mt-auto max-sm:gap-2.5 max-sm:border-t max-sm:border-line max-sm:bg-surface max-sm:px-4 max-sm:pb-[var(--sheet-pad,0px)] max-sm:pt-2.5";
