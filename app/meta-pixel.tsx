import { Suspense } from "react";
import Script from "next/script";
import { META_PIXEL_ID } from "@/lib/meta-pixel";
import { MetaPixelPageView } from "./meta-pixel-pageview";
import { MetaPixelSubscribe } from "./meta-pixel-subscribe";

// Official Meta Pixel base code: loads fbevents.js once, then init + first PageView. Client navigations send theirs from MetaPixelPageView.
const BASE_CODE = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${META_PIXEL_ID}');fbq('track','PageView');`;

export function MetaPixel() {
  return (
    <>
      <Script id="meta-pixel" strategy="afterInteractive">{BASE_CODE}</Script>
      <noscript>
        {/* Official fallback for visitors without JavaScript; next/image cannot render a tracking pixel. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img height="1" width="1" style={{ display: "none" }} alt="" src={`https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1`} />
      </noscript>
      <Suspense fallback={null}>
        <MetaPixelPageView />
        <MetaPixelSubscribe />
      </Suspense>
    </>
  );
}
