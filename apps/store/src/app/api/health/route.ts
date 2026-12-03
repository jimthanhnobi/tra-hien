export function GET() {
  return new Response("Healthy", { headers: { "Cache-Control": "no-store" } });
}
