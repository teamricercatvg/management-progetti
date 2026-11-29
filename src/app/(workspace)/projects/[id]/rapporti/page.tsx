import ReportRegister from "./report-register";
export const metadata = { title: "Rapporti operativi" };
export default function Page(props: {params: Promise<{ id: string }>; searchParams: Promise<Record<string,string|undefined>>}) {
  return <ReportRegister {...props} />;
}
