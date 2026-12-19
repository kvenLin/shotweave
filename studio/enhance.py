"""Original detail-preserving, tiled 2x video pipeline; use a separate CUDA environment."""
import os, subprocess as sp, sys, json
import numpy as np
import torch
from spandrel import ModelLoader
from torch.nn import functional as F

ff, fp, src, out, weights, strength = sys.argv[1:]
hidden = getattr(sp, "CREATE_NO_WINDOW", 0)
cmd = [ff, "-hide_banner", "-nostdin", "-loglevel", "error", "-y"]
meta = json.loads(sp.check_output([fp, "-v", "error", "-of","json", "-select_streams", "v:0",
    "-show_streams", "-count_packets", src], creationflags=hidden))["streams"][0]
w,h = meta["width"],meta["height"]
audio = sp.check_output([fp, "-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name", "-of", "csv=p=0", src], creationflags=hidden).strip()
audio_args = ["-c:a", "copy"] if audio == b"aac" else ["-c:a", "aac", "-b:a", "256k"]
model = ModelLoader().load_from_state_dict(torch.load(weights,map_location="cpu",weights_only=True)).model
model = model.eval().requires_grad_(False).to(device="cuda",dtype=torch.float16)
torch.set_num_threads(3)

@torch.inference_mode()
def recover(data):
    pixels = torch.from_numpy(np.frombuffer(bytearray(data),np.uint8).reshape(h,w,3))
    x = pixels.permute(2,0,1)[None].cuda().half()/255
    x = F.pad(x,(0,w%2,0,h%2),mode="replicate")
    y = F.interpolate(x.float(),scale_factor=2,mode="bicubic",align_corners=False)
    for j in range(0,h,512):
        for i in range(0,w,512):
            a,b = max(0,j-32),max(0,i-32)
            tile = model(x[:,:,a:j+544,b:i+544]).float()
            base = y[:,:,2*j:2*(j+512),2*i:2*(i+512)]
            dy,dx = (j-a)*2,(i-b)*2
            detail = tile[:,:,dy:dy+base.shape[-2],dx:dx+base.shape[-1]]-base
            base.add_(float(strength)*.12*torch.tanh(detail/.12))
    return y[0,:,:h*2,:w*2].clamp(0,1).mul(255).round().byte().permute(1,2,0).contiguous().cpu().numpy().tobytes()

decoder = sp.Popen(cmd+["-noautorotate","-i",src,"-an","-fps_mode","passthrough","-pix_fmt","rgb24","-f","rawvideo","-"],stdout=sp.PIPE,creationflags=hidden)
encoder = sp.Popen(cmd+["-f","rawvideo","-video_size",f"{2*w}x{2*h}","-framerate",meta["avg_frame_rate"],
    "-pix_fmt","rgb24","-i","-","-i",src,"-map","0:v","-map","1:a?","-c:v","libx264",
    "-pix_fmt","yuv420p","-crf","15","-preset","veryfast",*audio_args,"-movflags","+faststart",out],
    stdin=sp.PIPE,creationflags=hidden)
try:
    n=0
    while raw:=decoder.stdout.read(w*h*3):
        encoder.stdin.write(recover(raw))
        n+=1
        if n%5==1: print("FRAME",n,meta.get("nb_read_packets",n+1),flush=True)
    encoder.stdin.close()
    if decoder.wait() or encoder.wait() or not n: raise RuntimeError("video I/O failed")
finally:
    for proc in (decoder,encoder):
        if proc.poll() is None: proc.kill()
