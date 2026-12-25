import Link from "next/link";

/** The same words for a wrong code and for goods not shown yet, so a label never tells more than the shop does. */
export default function UnknownProductQr() {
  return (
    <section className="my-6 rounded-none border border-[#EAEAEA] bg-white p-8 text-center">
      <h1 className="text-2xl font-bold text-[#0A0A0A] sm:text-3xl">Chưa tìm thấy sản phẩm của tem này</h1>
      <p className="mx-auto mt-3 max-w-xl text-sm text-[#474747]">
        Tem có thể bị mờ hoặc sản phẩm không có trên trang web. Bạn thử quét lại, hoặc đưa tem cho nhân viên cửa hàng xem giúp.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Link
          href="/cua-hang"
          className="rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#9E661F]"
        >
          Xem cửa hàng
        </Link>
        <Link
          href="/"
          className="rounded-[2px] border border-[#3B1F11] px-4 py-2 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white"
        >
          Về trang chủ
        </Link>
      </div>
    </section>
  );
}
