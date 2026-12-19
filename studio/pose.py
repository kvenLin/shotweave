"""CPU-only, top-down RTMPose. Guide pixels are never copied into the candidate."""
import json
from pathlib import Path
import sys

import cv2 as cv
import numpy as np
import onnxruntime as ort

cv.setNumThreads(2)
JOINTS = ['nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar',
          'leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow',
          'leftWrist', 'rightWrist', 'leftHip', 'rightHip', 'leftKnee',
          'rightKnee', 'leftAnkle', 'rightAnkle']
PARTS = {'body': [0, *range(5, 17)], 'arms': list(range(5, 11)),
         'legs': list(range(11, 17)), 'head': list(range(5))}
EDGES = [(0, 1), (0, 2), (1, 3), (2, 4), (5, 6), (5, 7), (7, 9),
         (6, 8), (8, 10), (5, 11), (6, 12), (11, 12), (11, 13),
         (12, 14), (13, 15), (14, 16)]
THRESHOLD = .36


def read_clip(file, n, size):
    cap = cv.VideoCapture(file, cv.CAP_FFMPEG)
    try:
        for _ in range(n):
            ok, im = cap.read()
            if not ok:
                raise ValueError("视频帧不足，请使用本镜完整候选")
            yield cv.resize(im, size, interpolation=cv.INTER_AREA)
        if cap.grab():
            raise ValueError("候选和引导帧数不一致")
    finally:
        cap.release()


def locate(session, image, box, angle):
    x, y, w, h = box
    rad = np.deg2rad(angle)
    rot = np.array([[np.cos(rad), -np.sin(rad)], [np.sin(rad), np.cos(rad)]])
    scale = max((abs(rot.T) @ [w, h]) / [192, 256]) * 1.22
    corner = np.array([x+w/2, y+h/2]) - rot @ [96*scale, 128*scale]
    transform = np.column_stack([rot*scale, corner]).astype('f')
    crop = cv.warpAffine(image, transform, (192, 256), flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP)
    rgb = (crop[:, :, ::-1].astype('f') - np.float32([123.675, 116.28, 103.53])) / np.float32([58.395, 57.12, 57.375])
    a, b = session.run(None, {'input': np.ascontiguousarray(rgb.transpose(2, 0, 1)[None])})
    coords = np.stack([a[0].argmax(-1), b[0].argmax(-1)], 1) @ rot.T * (.5 * scale) + corner
    score = np.minimum(a[0].max(-1), b[0].max(-1))
    score[((coords < 0) | (coords >= image.shape[1::-1])).any(1)] = 0
    # Reject a second, more prominent performer outside the tracked torso.
    torso = coords[[5, 6, 11, 12]]
    if np.any(abs(torso.mean(0) - [x+w/2, y+h/2]) > np.maximum([w*.85, h*.85], max(w, h)*.25)):
        score[:] = 0
    return np.column_stack([coords, score])


def smooth(track):
    # Do not carry invisible joints across occlusions.
    out = track.copy()
    for i in range(1, len(track)-1):
        a, b, c = track[i-1:i+2]
        ok = np.minimum(a[:, 2], c[:, 2]) >= THRESHOLD
        mid = (a[:, :2]+c[:, :2])*.5
        delta = np.linalg.norm(mid-b[:, :2], axis=1)
        steady = np.linalg.norm(a[:, :2]-c[:, :2], axis=1)
        out[i, ok & (delta > 32 + steady), 2] = 0
        ok &= (b[:, 2] >= THRESHOLD) & (delta < 18)
        out[i, ok, :2] = .6*b[ok, :2]+.4*mid[ok]
    return out


def schedule(ref, old, images, boxes, ids, cfg, at):
    """Stay monotone. Compare local luminance plus mutually visible joints only."""
    n = len(ref)
    times = np.arange(n, dtype=float)
    if not cfg['align']:
        return times
    if cfg.get('beats'):
        pairs = [(at(p['frame']), p['takeFrame']) for p in cfg['beats']]
        if pairs[0][0] > 0:
            pairs.insert(0, (0, 0))
        if pairs[-1][0] < n-1:
            pairs.append((n-1, n-1))
        path = np.interp(times, *zip(*pairs))
    else:
        costs = np.full((n, n), np.inf)
        prev = np.zeros((n, n), int)
        costs[0, 0] = 0
        radius = min(9, n//6)
        for i in range(1, n):
            x, y, w, h = boxes[i] / 4
            a = np.s_[max(0, int(y-h*.14)):int(y+h*1.14), max(0, int(x-w*.2)):int(x+w*1.2)]
            for j in range(max(0, i-radius), min(n, i+radius+1)):
                diff = cv.absdiff(images[0][i][a], images[1][j][a]).mean()
                ok = np.minimum(ref[i, ids, 2], old[j, ids, 2]) >= THRESHOLD
                dist = np.linalg.norm(ref[i, ids, :2]-old[j, ids, :2], axis=1)
                if ok.sum() >= 3:
                    diff += min(14., float(np.median(dist[ok])) * 64 / max(w*4, h*4))
                cost, k = min((costs[i-1, k]+(1.7 if k != j-1 else 0), k)
                              for k in range(max(0, j-2), j+1))
                costs[i, j] = cost + diff + .48*abs(i-j)
                prev[i, j] = k
        path = times.copy()
        for i in range(n-1, 0, -1):
            path[i-1] = prev[i, int(path[i])]
        path = np.convolve(np.pad(path, 2, mode='edge'), [1, 2, 3, 2, 1], 'valid')/9
        path[0], path[-1] = 0, n-1
    return times + (path-times)*cfg['align']


def interpolate(a, b, t):
    if t < .04:
        return a
    if t > .96:
        return b
    h, w = a.shape[:2]
    def grey(im):
        return cv.resize(cv.cvtColor(im, cv.COLOR_BGR2GRAY), (w//2, h//2))
    u, v = grey(a), grey(b)
    flow = cv.calcOpticalFlowFarneback(u, v, None, .5, 4, 19, 3, 5, 1.1, 0)
    flow = cv.resize(flow, (w, h))*2
    grid = np.stack(np.meshgrid(np.arange(w), np.arange(h)), 2).astype('f')
    def warp(im, f):
        return cv.remap(im, grid+f*flow, None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
    return cv.addWeighted(warp(a, -t), 1-t, warp(b, 1-t), t, 0)


def pin(track, pts, at, size, key):
    for joint, name in enumerate(JOINTS):
        entries = [(at(p['frame']), np.array([v['x'], v['y']])*size)
                   for p in pts if p['joint'] == name and (v := p.get(key) if key else p)]
        entries.sort(key=lambda p: p[0])
        for idx, (i, xy) in enumerate(entries):
            if idx:
                j, last = entries[idx-1]
                if i-j <= 12:
                    for k in range(j, i):
                        track[k, joint] = [*(last+(xy-last)*(k-j)/(i-j)), 1.]
            track[i, joint] = [*xy, 1.]


def bones(img, points, ids, color, radius):
    active = {k for k in ids if points[k, 2] >= THRESHOLD}
    for k in active:
        cv.circle(img, tuple(points[k, :2].astype(int)), radius, color, -1, cv.LINE_AA)
    for a, b in EDGES:
        if a in active and b in active:
            cv.line(img, tuple(points[a, :2].astype(int)), tuple(points[b, :2].astype(int)),
                    color, max(2, int(radius*1.55)), cv.LINE_AA)


def field(size, box, target, current, ids, gain):
    """Bounded inverse displacement field from trusted joint correspondences."""
    w, h = size
    span = max(box[2:])
    reach = min(.22*span, min(size)*.125)
    ok = np.minimum(target[ids, 2], current[ids, 2]) >= THRESHOLD
    diff = current[ids, :2]-target[ids, :2]
    dist = np.linalg.norm(diff, axis=1)
    ok &= dist <= span*.42
    good = int(ok.sum())
    disp = np.zeros((h//8, w//8, 2), 'f')
    if good and gain:
        # Soft falloff outside limbs. Cap per-joint movement even on crossed wrists.
        yy, xx = np.mgrid[:h//8, :w//8].astype('f')*8+3.5
        total = np.full(xx.shape, .18, 'f')
        for j, offset, dt in zip(np.asarray(ids)[ok], diff[ok], dist[ok]):
            x, y = target[j, :2]
            confidence = min(target[j, 2], current[j, 2])
            weight = np.exp(-((xx-x)**2+(yy-y)**2)/(2*max(8, span*.15)**2))*confidence
            disp += weight[..., None]*offset*(gain*min(1., reach/max(1., dt)))
            total += weight
        disp /= total[..., None]
    return disp, good, float(np.median(dist[ok])) if good else None


def region(size, box, tracks, ids, cfg):
    w, h = size
    x, y, bw, bh = box
    r = max(6, round(max(bw, bh)*cfg['padding']))
    mask = np.zeros((h, w), 'uint8')
    if cfg['part'] == 'body':
        cv.rectangle(mask, (round(x), round(y)), (round(x+bw), round(y+bh)), 255, -1)
    for pts in tracks:
        bones(mask, pts, ids, 255, r)
    kernel = max(3, int(r*.4))
    # Feather on a smaller grid and keep a finite zero boundary.
    small = cv.resize(mask, (w//4, h//4), interpolation=cv.INTER_AREA)
    small = cv.dilate(small, np.ones((kernel, kernel), 'uint8'))
    return cv.resize(cv.GaussianBlur(small, (kernel*2+1,)*2, kernel*.44), size)


def compare(ref, old, new, boxes, active, ids):
    # Use a paired sample, independent of time remapping or manual pins.
    scores = np.minimum(np.minimum(old[:, ids, 2], new[:, ids, 2]), ref[:, ids, 2])
    before, after = [np.linalg.norm(track[:, ids, :2]-ref[:, ids, :2], axis=2)
                     for track in (old, new)]
    ok = (scores >= THRESHOLD) & (np.maximum(before, after) <= boxes[:, 2:].max(1)[:, None]*.42)
    ok &= np.isin(np.arange(len(ref)), active)[:, None]
    def median(x):
        return round(float(np.median(x[ok])), 2) if np.any(ok) else None
    return dict(samples=int(ok.sum()), frames=int(ok.any(1).sum()),
                beforePx=median(before), afterPx=median(after))


def main(c, action):
    prepare = action == 'prepare'
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(c['model'], sess_options=opts, providers=['CPUExecutionProvider'])
    cfg, n = c['pose'], c['frames']
    size = w, h = tuple(c['size'])
    ids = PARTS[cfg['part']]
    def at(frame):
        return int(.5+(n-1)*(frame-c['start'])/(c['end']-1-c['start']))
    # Match exactly the action interval represented by each repeated guide frame.
    source = np.floor(np.linspace(c['start'], c['end']-1, n)+.5).astype(int)
    active = np.where((source >= cfg['start']) & (source < cfg['end']))[0]
    if not len(active):
        raise ValueError("原片区间没有对应的引导帧")
    l, r = int(active[0]), int(active[-1])
    indices = sorted(set(np.linspace(l, r, 6).round().astype(int)))
    if c.get('center') is not None:
        i = at(c['center'])
        indices = list(range(max(0, i-3), min(n, i+4)))
    marks = cfg['marks']
    boxes = np.column_stack([np.interp(np.linspace(c['start'], c['end']-1, n),
                                        [b['frame'] for b in marks], [b[key]*dim for b in marks])
                             for key, dim in zip('xywh', size*2)])
    angles = np.interp(np.linspace(c['start'], c['end']-1, n),
                       [b['frame'] for b in marks], [b.get('angle',0) for b in marks])
    if action == 'verify':
        new = smooth(np.array([locate(session, image, boxes[i], angles[i])
                              for i, image in enumerate(read_clip('repaint.mp4', n, size))]))
        with np.load('tracks.npz', allow_pickle=False) as data:
            check = compare(data['ref'], data['old'], new, boxes, active, ids)
        Path('pose-check.json').write_text(json.dumps(check), encoding='utf-8')
        return
    tracks, images, refs = [], [], {}
    for file in (c['guide'], c['base']):
        poses, tiny = [], []
        for i, image in enumerate(read_clip(file, n, size)):
            poses.append(locate(session, image, boxes[i], angles[i]))
            tiny.append(cv.resize(cv.cvtColor(image, cv.COLOR_BGR2GRAY), (w//4, h//4), interpolation=cv.INTER_AREA))
            if not tracks and i in indices:
                refs[i] = image
        tracks.append(smooth(np.asarray(poses)))
        images.append(tiny)
    ref, old = tracks
    if prepare:
        np.savez('tracks.npz', ref=ref, old=old)
    times = schedule(ref, old, images, boxes, ids, cfg, at)
    matched = old[times.round().astype(int)].copy()
    pin(ref, cfg.get('pins', []), at, size, None)
    pin(matched, cfg.get('pins', []), at, size, 'from')
    disps, masks, weak, errors, pairs = [], [], [], [], []
    for i, box in enumerate(boxes):
        shift, count, err = field(size, box, ref[i], matched[i], ids, cfg['align'])
        disps.append(shift)
        pairs.append(count)
        if l <= i <= r:
            if count < (4 if cfg['part']=='body' else 2):
                weak.append(int(source[i]))
            if err is not None:
                errors.append(err)
        # Include both the old silhouette and the corrected one to avoid double contours.
        masks.append(region(size, box, [old[i], matched[i], ref[i]], ids, cfg))
    columns, areas = [], []
    decoder = iter(read_clip(c['base'], n, size))
    cache, pos = {}, -1
    grid = np.stack(np.meshgrid(np.arange(w), np.arange(h)), 2).astype('f')
    if prepare:
        canvas = open('canvas.bgr', 'wb')
        gray = open('mask.gray', 'wb')
    for i in range(n):
        before, after = max(0, i-1), min(n-1, i+1)
        alpha = cv.addWeighted(masks[i], .6, cv.addWeighted(masks[before], .5, masks[after], .5, 0), .4, 0)
        fade = min(1., (i-l+1)/3 if l else 1., (r-i+1)/3 if r<n-1 else 1.)
        if i < l or i > r:
            alpha[:] = 0
        elif fade < 1:
            alpha = (alpha * fade).astype('uint8')
        area = np.count_nonzero(alpha) / (w*h)
        areas.append(area)
        if not prepare and i not in indices:
            continue
        t = float(times[i])
        j = int(t)
        k = min(j+1, n-1)
        while pos < max(i, k):
            pos += 1
            cache[pos] = next(decoder)
        original = cache[i]
        for index in list(cache):
            if index < min(i, j):
                del cache[index]
        out = original
        if area and cfg['align']:
            out = interpolate(cache[j], cache[k], t-j)
            shift = (disps[before]+disps[i]*2+disps[after])*.25
            if np.max(np.abs(shift)) > .5:
                out = cv.remap(out, grid+cv.resize(shift, size), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
            a = alpha[:, :, None].astype('f')/255
            out = np.rint(out*a + original*(1-a)).astype('uint8')
        if prepare:
            canvas.write(out.tobytes())
            gray.write(alpha.tobytes())
        if i in indices:
            top, mid = refs[i], original.copy()
            bones(top, ref[i], ids, (40, 255, 190), 5)
            bones(mid, old[i], ids, (0, 185, 255), 5)
            low = out.copy()
            low[:, :, 2] = np.maximum(low[:, :, 2], (alpha*.68).astype('uint8'))
            cv.putText(top, str(source[i]), (10, 44), cv.FONT_HERSHEY_SIMPLEX, 1.4, (245, 245, 245), 3, cv.LINE_AA)
            cv.putText(mid, f'{i} > {t:.1f}', (10, 44), cv.FONT_HERSHEY_SIMPLEX, 1.2, (245, 245, 245), 3, cv.LINE_AA)
            columns.append(cv.resize(np.vstack([top,mid,low]),(min(310,round(290*w/h)), min(870,round(930*h/w))), interpolation=cv.INTER_AREA))
    if prepare:
        canvas.close()
        gray.close()
    if not cv.imwrite('preview.png', np.hstack(columns)):
        raise IOError("无法写入预览")
    report = dict(weakFrames=sorted(set(weak)), activeFrames=r-l+1, validFrames=int(sum(a>0 for a in areas)),
                  meanArea=round(float(np.mean(areas[l:r+1])), 4), maxArea=round(max(areas), 4),
                  jointErrorPx=round(float(np.median(errors)), 2) if errors else None,
                  takeFrames=[int(i) for i in indices], sourceFrames=[int(source[i]) for i in indices],
                  matchedFrames=times.round(2).tolist(), pairs=pairs)
    Path('pose-report.json').write_text(json.dumps(report), encoding='utf-8')


def control(c):
    """Extract a sparse pose guide. Assumes one subject per horizontal region."""
    w, h = c['size']
    regions = 2 if c['pair'] else 1
    boxes = [(i*w/regions, 0, w/regions, h) for i in range(regions)]
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    session = ort.InferenceSession(c['model'], sess_options=opts, providers=['CPUExecutionProvider'])
    tracks = [[] for _ in boxes]
    for img in read_clip('structure.mp4', c['frames'], (w, h)):
        for track, box in zip(tracks, boxes):
            track.append(locate(session, img, box, 0))
    tracks = [smooth(np.asarray(track)) for track in tracks]
    for track in tracks:
        ok = (track[:, :, 2] >= THRESHOLD).sum(axis=1)
        if (ok >= 4).mean() < .6:
            raise ValueError('骨架可见率太低，请换全身参考、切换人数或使用预制引导')
    edges = [(17, 6), (17, 5), (6, 8), (8, 10), (5, 7), (7, 9),
             (17, 12), (12, 14), (14, 16), (17, 11), (11, 13), (13, 15),
             (17, 0), (0, 2), (2, 4), (0, 1), (1, 3)]
    hues = np.array([[[i*10, 255, 255] for i in range(18)]], dtype=np.uint8)
    colors = cv.cvtColor(hues, cv.COLOR_HSV2BGR)[0].tolist()
    radius = max(2, round(min(w, h)/128))
    video = cv.VideoWriter('skeleton.mp4', cv.VideoWriter_fourcc(*'mp4v'), 24, (w,h))
    if not video.isOpened():
        raise IOError('骨架视频编码器不可用')
    try:
        for t in range(c['frames']):
            img = np.zeros((h, w, 3), np.uint8)
            for track in tracks:
                neck = track[t, [5, 6]].mean(axis=0)
                neck[2] = track[t, [5, 6], 2].min()
                pts = np.vstack((track[t], neck))
                xy = pts[:, :2].round().astype(int).tolist()
                for k, (a, b) in enumerate(edges):
                    if min(pts[a,2], pts[b,2]) >= THRESHOLD:
                        cv.line(img, xy[a], xy[b], [v*.65 for v in colors[k]], radius*2, cv.LINE_AA)
                for k, pos in enumerate(xy):
                    if pts[k,2] >= THRESHOLD:
                        cv.circle(img, pos, radius, colors[k], -1, cv.LINE_AA)
            video.write(img)
    finally:
        video.release()


if __name__ == '__main__':
    c = json.loads(Path('pose-input.json').read_text(encoding='utf-8'))
    if sys.argv[1] == 'control':
        control(c)
    else:
        main(c, sys.argv[1])
