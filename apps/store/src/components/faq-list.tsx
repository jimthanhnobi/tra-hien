import type { FaqContent } from "@/lib/faq";
import { RichHtml } from "@/components/rich-html";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]";

/** Dùng thẻ details có sẵn của trình duyệt: không cần JavaScript, câu trả lời luôn nằm trong HTML. */
export function FaqList({ faq }: { faq: FaqContent }) {
  const titled = faq.groups.filter((group) => group.titleHtml);
  return (
    <div data-testid="faq-list" className="space-y-8">
      <RichHtml html={faq.introHtml} />

      {titled.length > 1 ? (
        <nav aria-label="Nhóm câu hỏi" className="flex flex-wrap gap-2">
          {faq.groups.map((group, index) =>
            group.titleHtml ? (
              <a
                key={index}
                href={`#nhom-${index + 1}`}
                className={`inline-flex min-h-9 items-center border border-[#DDDDDD] bg-white px-3 text-[13.5px] text-[#222222] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] ${FOCUS}`}
                dangerouslySetInnerHTML={{ __html: group.titleHtml }}
              />
            ) : null
          )}
        </nav>
      ) : null}

      {faq.groups.map((group, index) => (
        <section key={index} id={`nhom-${index + 1}`} className="scroll-mt-36">
          {group.titleHtml ? (
            <h2
              className="mb-2 text-lg font-bold text-[#0A0A0A] sm:text-xl"
              dangerouslySetInnerHTML={{ __html: group.titleHtml }}
            />
          ) : null}
          <RichHtml html={group.introHtml} className="mb-3" />
          <div className="border-t border-[#E5E5E5]">
            {group.items.map((item, itemIndex) => (
              <details key={itemIndex} className="group border-b border-[#E5E5E5]">
                <summary
                  className={`flex cursor-pointer list-none items-start justify-between gap-4 py-3.5 text-[15px] text-[#0A0A0A] transition-colors hover:text-[var(--tea-btn)] [&::-webkit-details-marker]:hidden ${FOCUS}`}
                >
                  <h3
                    className="min-w-0 break-words font-semibold leading-6"
                    dangerouslySetInnerHTML={{ __html: item.questionHtml }}
                  />
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="mt-1 h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <div className="pb-5 sm:pr-10">
                  <RichHtml html={item.answerHtml} imageCaptions />
                </div>
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
