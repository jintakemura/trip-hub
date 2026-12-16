(() => {
  "use strict";
  const width = 720, height = 1280, fps = 30;
  const font = '"Zen Kaku Gothic New", system-ui, sans-serif';

  function drawFrame(ctx, trip, frame, frames) {
    // Leave a readable opening and arrival even when a long route is sped up.
    const fraction = Math.max(0, Math.min(1, (frame - fps * 0.6) / (frames - 1 - fps * 1.5)));
    const position = fraction * trip.legs.length;
    const index = Math.min(trip.legs.length - 1, Math.floor(position));
    const leg = trip.legs[index];
    const progress = Math.max(0, Math.min(1, (position - index - 0.06) / 0.88));
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#112945");
    bg.addColorStop(1, "#081625");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(0, 246);
    ctx.scale(2, 2);
    ctx.beginPath();
    ctx.rect(0, 0, width / 2, 322);
    ctx.clip();
    trip.draw(ctx, width / 2, 322, index, progress, frame * 1000 / fps);
    ctx.restore();

    ctx.textAlign = "left";
    ctx.fillStyle = "#9edccf";
    ctx.font = "600 26px " + font;
    ctx.fillText("Trip HUB", 48, 162);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 44px " + font;
    ctx.fillText(trip.title, 48, 224, 624);
    ctx.font = "600 26px " + font;
    ctx.fillStyle = "#9edccf";
    ctx.fillText((index + 1) + " / " + trip.legs.length + "　" + [leg.mode || (leg.fly ? "飛行機" : ""),leg.locationNote].filter(Boolean).join("・"), 48, 935, 624);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 36px " + font;
    ctx.fillText(leg.from, 48, 997, 624);
    ctx.font = "700 48px " + font;
    ctx.fillText("→ " + leg.to, 48, 1065, 624);
  }

  function attach(getTrip) {
    const byId = id => document.getElementById(id);
    const create = byId("storyCreate"), cancel = byId("storyCancel"), download = byId("storyDownload");
    const share = byId("storyShare"), status = byId("storyStatus");
    let worker = null, file = null, url = null, resume = null;
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && resume) {
        const next = resume;
        resume = null;
        next();
      }
    });

    function stop() {
      resume = null;
      if (worker) worker.terminate();
      worker = null;
      create.disabled = false;
      cancel.hidden = true;
    }
    function reset() {
      stop();
      if (url) URL.revokeObjectURL(url);
      url = file = null;
      download.removeAttribute("href");
      download.hidden = share.hidden = true;
      status.textContent = "";
    }
    function failed() {
      reset();
      status.textContent = "動画を作成できませんでした。ページを開き直してもう一度お試しください。";
    }
    create.addEventListener("click", () => {
      reset();
      try {
        const trip = getTrip();
        if (!trip) return;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", {alpha: false, willReadFrequently: true});
        const frames = Math.round(fps * Math.min(60, 1.5 + 3 * trip.legs.length));
        let frame = 0;
        const task = new Worker("./globe-story-worker.js");
        worker = task;
        create.disabled = true;
        cancel.hidden = false;
        status.textContent = "動画を準備中…";
        task.onerror = () => { if (worker === task) failed(); };
        task.onmessage = async ({data}) => {
          if (worker !== task) return;
          try {
            if (data.type === "error") { failed(); return; }
            if (data.type === "complete") {
              const name = String(trip.title).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80);
              file = new File([data.bytes], (name || "Trip HUB") + "-ストーリー.mp4", {type: "video/mp4"});
              url = URL.createObjectURL(file);
              download.href = url;
              download.download = file.name;
              download.hidden = false;
              stop();
              status.textContent = "動画ができました（縦長9:16・MP4）。";
              share.hidden = !navigator.canShare?.({files: [file]});
              return;
            }
            if (frame === 0 && trip.prepare) await trip.prepare();
            if (worker !== task) return;
            // The worker requests one frame at a time. Keep that request
            // until the page is visible again, without polling or skipping.
            if (document.hidden) {
              resume = () => task.onmessage({data});
              status.textContent = "動画作成を一時停止中です。画面に戻ると再開します。";
              return;
            }
            if (frame === frames) {
              task.postMessage({type: "finish"});
              return;
            }
            drawFrame(ctx, trip, frame, frames);
            const buffer = ctx.getImageData(0, 0, width, height).data.buffer;
            task.postMessage({type: "frame", buffer}, [buffer]);
            frame++;
            const message = "動画を作成中… " + Math.floor(100 * frame / frames) + "%";
            if (status.textContent !== message) status.textContent = message;
          } catch (error) { failed(); }
        };
        task.postMessage({type: "start", width, height, fps});
      } catch (error) { failed(); }
    });
    share.addEventListener("click", async () => {
      if (!file) return;
      try { await navigator.share({files: [file]}); }
      catch (error) { if (error.name !== "AbortError") status.textContent = "「MP4をダウンロード」から保存できます。"; }
    });
    cancel.addEventListener("click", () => {
      reset();
      status.textContent = "動画の作成をキャンセルしました。";
    });
    window.addEventListener("pagehide", reset);
    return {reset};
  }
  window.TripGlobeStory = {attach};
})();
