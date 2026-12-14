/* h264-mp4-encoder 1.0.12 is loaded only when a video is requested. */
importScripts("./vendor/h264-mp4-encoder-1.0.12.js");

let encoder;
self.onmessage = async ({data}) => {
  try {
    if (data.type === "start") {
      encoder = await HME.createH264MP4Encoder();
      encoder.width = data.width;
      encoder.height = data.height;
      encoder.frameRate = data.fps;
      encoder.speed = 8;
      encoder.kbps = 3800;
      encoder.initialize();
    } else if (data.type === "frame") {
      encoder.addFrameRgba(new Uint8Array(data.buffer));
    } else if (data.type === "finish") {
      encoder.finalize();
      const bytes = encoder.FS.readFile(encoder.outputFilename);
      encoder.delete();
      self.postMessage({type: "complete", bytes}, [bytes.buffer]);
      return;
    }
    self.postMessage({type: "ready"});
  } catch (error) {
    self.postMessage({type: "error"});
  }
};
