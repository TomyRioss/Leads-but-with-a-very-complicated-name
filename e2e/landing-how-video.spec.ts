import { expect, test } from "@playwright/test";

// Sección "Cómo funciona" de la landing: título, descripción y video vertical.
const CASES = [
  { path: "/", title: "Cómo funciona", description: "En menos de 5 minutos podes contactar tus primeros clientes potenciales y comenzar a vender tú producto.", warning: "El envío automático por Gmail está desactivado temporalmente." },
  { path: "/en", title: "How it works", description: "In less than 5 minutes you can contact your first potential customers and start selling your product.", warning: "Automatic sending via Gmail is temporarily disabled." },
];

for (const { path, title, description, warning } of CASES) {
  test(`landing ${path}: sección "${title}" con video`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(path);
    const section = page.locator("#how-video");
    await expect(section.getByRole("heading", { level: 2, name: title })).toBeVisible();
    await expect(section.getByText(description)).toBeVisible();
    await expect(section.getByTestId("gmail-warning")).toBeVisible();
    await expect(section.getByTestId("gmail-warning")).toContainText(warning);
    const video = section.locator("video");
    await expect(video).toBeVisible();
    await video.scrollIntoViewIfNeeded();
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
    const info = await video.evaluate((el: HTMLVideoElement) => ({ duration: el.duration, width: el.videoWidth, height: el.videoHeight, muted: el.muted, loop: el.loop, error: el.error?.code ?? null }));
    expect(info.error).toBeNull();
    expect(info.duration).toBeGreaterThan(0);
    expect(info.height).toBeGreaterThan(info.width);
    expect(info.muted && info.loop).toBe(true);
    // Primer bloque bajo el hero, seguido de los pasos; el video va sin marco ni padding.
    await expect(page.locator("main > section").nth(1)).toHaveAttribute("id", "how-video");
    await expect(page.locator("main > section").nth(2)).toHaveAttribute("id", "how");
    const frame = await video.evaluate((el) => { const style = getComputedStyle(el.parentElement!); return { border: style.borderTopWidth, padding: style.paddingTop }; });
    expect(frame).toEqual({ border: "0px", padding: "0px" });
    const box = await video.boundingBox();
    expect(box!.height / box!.width).toBeCloseTo(16 / 9, 1);
    expect(errors).toEqual([]);
  });
}
