// GET /careers/[roleId]/pdf — download ONE job description as a PDF.
//
// Public, like the page it mirrors. The document is built from the same
// `CareerVacancy` record as the page, so the two cannot drift. Every current
// role is prerendered at build time; an unknown id is a 404, not a blank PDF.

import { CAREER_VACANCIES, findCareerVacancy } from "@/lib/careers/vacancies";
import { generateVacancyPdf } from "@/lib/pdf/vacancyPdf";
import { absoluteUrl } from "@/lib/seo";

export const runtime = "nodejs";
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return CAREER_VACANCIES.map((vacancy) => ({ roleId: vacancy.id }));
}

// ASCII-safe filename for the Content-Disposition header.
function filenameFor(title: string): string {
  const slug =
    title
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "role";
  return `Accqui-${slug}-job-description.pdf`;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ roleId: string }> },
): Promise<Response> {
  const { roleId } = await params;
  const vacancy = findCareerVacancy(roleId);
  if (!vacancy) {
    return Response.json({ error: "Role not found." }, { status: 404 });
  }

  try {
    const bytes = await generateVacancyPdf({
      vacancy,
      pageUrl: absoluteUrl(`/careers/${vacancy.id}`),
      generatedAt: new Date(),
    });
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filenameFor(vacancy.title)}"`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    console.error("[careers/pdf] generation failed:", error);
    return Response.json(
      { error: "We couldn't build this PDF just now. Please try again." },
      { status: 500 },
    );
  }
}
