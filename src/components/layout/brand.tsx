import Image from "next/image";
import Link from "next/link";
import rotexLogo from "@/public/rotex-logo.png";

export function Brand() {
  return (
    <Link aria-label="ROTEX, beranda" className="brand" href="/">
      <Image src={rotexLogo} alt="" className="brand-logo" sizes="(max-width: 500px) 116px, 136px" />
    </Link>
  );
}
