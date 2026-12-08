import { redirect } from "next/navigation";

/** The admin panel has no public home page: logged-in users go to the dashboard, others to login (see proxy.ts). */
export default function Home() {
  redirect("/dashboard");
}
