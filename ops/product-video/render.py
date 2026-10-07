"""Reproducible product-photo motion video; no AI inference or app/native build."""
import argparse, hashlib, json, math, subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public/product-videos-v1"
SOURCE = ROOT / "public/experience-catalog-v1/ski-04.png"
FPS, SECONDS, WIDTH, HEIGHT = 24, 12, 720, 1280
FONT = Path("C:/Windows/Fonts/msyh.ttc")
BOLD = Path("C:/Windows/Fonts/msyhbd.ttc")
SHA = lambda b: hashlib.sha256(b).hexdigest()

def ease(t):
    t = max(0, min(1, t))
    return t*t*(3-2*t)

def frame(source, t):
    # Original photo is the visual source in every shot; no invented rear view or material.
    scene = min(3, int(t/3))
    local = (t-scene*3)/3
    boxes = [(0,0,1254,1254), (278,62,980,764), (258,390,996,1128), (0,0,1254,1254)]
    labels = ["全貌 · 极夜黑", "细节 · 连帽轮廓", "细节 · 拉链与拼接", "探索你的配色灵感"]
    def shot(index, progress):
        canvas = Image.new("RGB", (WIDTH,HEIGHT), (236,238,241))
        draw = ImageDraw.Draw(canvas)
        draw.text((48,94), "IDO", font=ImageFont.truetype(str(BOLD),38), fill=(21,24,28))
        draw.text((48,153), "极夜黑滑雪服", font=ImageFont.truetype(str(BOLD),43), fill=(21,24,28))
        draw.text((49,219), labels[index], font=ImageFont.truetype(str(FONT),24), fill=(82,89,96))
        draw.line((49,266,671,266), fill=(205,210,216), width=1)
        box = boxes[index]
        # Gentle in/out push; all coordinates refer to the inspected 1254-square original.
        zoom = 1+0.045*(ease(progress) if index!=3 else 1-ease(progress))
        cx,cy=(box[0]+box[2])/2,(box[1]+box[3])/2
        half=(box[2]-box[0])/2/zoom
        crop=source.crop((cx-half,cy-half,cx+half,cy+half)).resize((720,720),Image.Resampling.LANCZOS)
        mask=Image.new("L",(720,720),255)
        md=ImageDraw.Draw(mask)
        for row in range(36):
            alpha=round(255*row/36)
            md.line((0,row,719,row),fill=alpha)
            md.line((0,719-row,719,719-row),fill=alpha)
        canvas.paste(crop,(0,290),mask)
        draw.text((49,1045), "雪线户外", font=ImageFont.truetype(str(FONT),22), fill=(95,101,107))
        draw.text((49,1083), "查看商品  /  定制同款", font=ImageFont.truetype(str(FONT),19), fill=(115,122,129))
        return canvas
    result=shot(scene,local)
    if scene>0 and local<0.13:
        result=Image.blend(shot(scene-1,1),result,ease(local/0.13))
    return result

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--ffmpeg",required=True)
    args=parser.parse_args()
    OUT.mkdir(parents=True,exist_ok=True)
    target=OUT/"ski-black-intro-v1.mp4"
    if target.exists(): raise SystemExit("Output exists; choose a new asset version before rendering.")
    source=Image.open(SOURCE).convert("RGB")
    if source.size!=(1254,1254): raise SystemExit("Unexpected source dimensions")
    cmd=[args.ffmpeg,"-hide_banner","-loglevel","error","-n","-f","rawvideo","-pix_fmt","rgb24",
         "-s",f"{WIDTH}x{HEIGHT}","-r",str(FPS),"-i","pipe:0","-an","-c:v","libx264","-preset","medium",
         "-crf","20","-profile:v","high","-level","3.1","-pix_fmt","yuv420p",
         "-maxrate","2500k","-bufsize","5000k","-g","48","-movflags","+faststart",
         "-metadata","title=极夜黑滑雪服 | IDO",str(target)]
    child=subprocess.Popen(cmd,stdin=subprocess.PIPE,stderr=subprocess.PIPE)
    try:
        for i in range(FPS*SECONDS):
            child.stdin.write(frame(source,i/FPS).tobytes())
        child.stdin.close()
        error=child.stderr.read().decode(errors="replace")
        if child.wait()!=0: raise RuntimeError(error)
    except BaseException:
        child.kill(); child.wait(); raise
    proof=ROOT/"docs/optimizations/2026-10-07/product-video"
    proof.mkdir(parents=True,exist_ok=True)
    for i,t in enumerate([1.5,4.5,7.5,10.5]):
        # Decode actual encoded frames, not pre-encode illustrations.
        subprocess.run([args.ffmpeg,"-hide_banner","-loglevel","error","-n","-ss",str(t),"-i",str(target),
                        "-frames:v","1",str(proof/f"frame-{i+1}.jpg")],check=True)
    frame(source,0).save(OUT/"ski-black-intro-v1.jpg",quality=91)
    subprocess.run([args.ffmpeg,"-hide_banner","-loglevel","error","-i",str(target),"-f","null","-"],check=True)
    video=target.read_bytes()
    manifest={
      "version":"product-video-20261007-v1","productId":"ffa56306-6708-5dab-88c4-93800e359574",
      "publisherId":"7c7490bc-9900-5516-84f1-2d7357fb7e87","storeId":"2ac59846-e789-51cd-bbae-6a472829aacf",
      "referencePostId":"f5c17c41-47e8-56d5-94f1-5d12d397e1a5",
      "title":"极夜黑滑雪服","body":"连帽轮廓、拉链与拼接细节。点击关联商品，查看商品详情或定制同款。",
      "source":{"path":str(SOURCE.relative_to(ROOT)).replace("\\","/"),"sha256":SHA(SOURCE.read_bytes())},
      "render":{"method":"original-photo-pan-crop-text","generativeInference":False,"width":WIDTH,"height":HEIGHT,
                "fps":FPS,"seconds":SECONDS,"frames":FPS*SECONDS,"videoCodec":"h264","pixelFormat":"yuv420p",
                "audio":False,"fastStart":True,"completeDecode":"passed","visualReview":"pending"},
      "files":[{"name":p.name,"bytes":p.stat().st_size,"sha256":SHA(p.read_bytes())}
               for p in [target,OUT/"ski-black-intro-v1.jpg"]],
      "deployment":{"status":"prepared-not-uploaded","base":"/mobile-candidate/static/product-videos-v1/",
                    "databaseChanged":False,"appBuild":False,"nativeDeviceAcceptance":False}
    }
    (ROOT/"ops/product-video/manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"video":str(target),"bytes":len(video),"seconds":SECONDS,"frames":FPS*SECONDS,"decode":"passed"},ensure_ascii=False))
if __name__=="__main__": main()
