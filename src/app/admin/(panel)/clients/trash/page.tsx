import { redirect } from "next/navigation";

// The leads Trash is now part of the Bin (all deleted items in one place).
export default function TrashPage() {
  redirect("/admin/trash?tab=leads");
}
