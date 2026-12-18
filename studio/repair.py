"""CPU-only processing of bounded, decoded buffers in an isolated queue directory."""
import json
import math
from pathlib import Path

try:
    import numpy as np
    from scipy import ndimage as ndi, signal
except ImportError as exc:
    raise SystemExit("接戏修复需要在工作台已配置的 Python 环境中安装 NumPy 和 SciPy") from exc


def ramp(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def luma(image):
    return image.astype('f') @ np.array([.299, .587, .114], dtype='f')


def sample(image, coords, order=1):
    return ndi.map_coordinates(image, coords, order=order, mode='nearest')


def sample_field(field, coords):
    return np.stack([sample(c, coords) for c in field])


def resize(field, shape):
    return ndi.zoom(field, (1, shape[0] / field.shape[1], shape[1] / field.shape[2]), order=1)


def smooth(field, sigma):
    return ndi.gaussian_filter(field, (0, sigma, sigma))


def flow(a, b):
    # Coarse-to-fine Lucas-Kanade. Displacement stays in full-resolution pixels.
    height, width = a.shape
    u = None
    for scale in (8, 4, 2):
        def octave(image):
            h, w = height // scale, width // scale
            reduced = image[:h*scale, :w*scale].reshape(h, scale, w, scale).mean((1, 3))
            return ndi.gaussian_filter(reduced, .72) - ndi.gaussian_filter(reduced, 8)

        y, z = octave(a), octave(b)
        grid = np.indices(y.shape, dtype='f')
        u = np.zeros_like(grid) if u is None else resize(u, y.shape)
        for _ in range(4):
            v = sample(z, grid + u / scale)
            fy, fx = np.gradient(y * .6 + v * .4)
            dt = y - v
            weight = 1 / np.sqrt(1 + (dt / 12)**2)

            def box(x):
                return ndi.uniform_filter(ndi.uniform_filter(x * weight, 11), 9)

            yy, xx, xy = box(fy*fy) + .52, box(fx*fx) + .52, box(fx*fy)
            yt, xt = box(fy*dt), box(fx*dt)
            determinant = yy * xx - xy**2
            delta = np.array([(xx*yt - xy*xt) / determinant, (yy*xt - xy*yt) / determinant])
            u = smooth(u + np.clip(delta, -1.7, 1.7) * scale * .85, 1.4)
    return u


def constrain(field, grid, region):
    # Stable landmarks drive the selected outline (e.g. chin, hair or earring).
    # Feather the edges rather than forcing all background pixels to follow it.
    if not region:
        return field
    h, w = grid.shape[1:]
    y, x = grid[0] / h, grid[1] / w
    l, t, r, b = (region[k] for k in ('left', 'top', 'right', 'bottom'))
    dx, dy = (r-l) * .16, (b-t) * .16
    mask = ramp((x-l)/dx)*ramp((r-x)/dx)*ramp((y-t)/dy)*ramp((b-y)/dy)
    values = np.zeros_like(field)
    weights = np.zeros_like(y)
    radius = max(2, round(min(h, w)*.018))
    for point in region['anchors']:
        px, py = point['x'], point['y']
        cx, cy = round(px*(w-1)), round(py*(h-1))
        patch = field[:, max(0, cy-radius):cy+radius+1, max(0, cx-radius):cx+radius+1]
        weight = 1 / (.025 + ((x-px)/(r-l))**2 + ((y-py)/(b-t))**2)**2
        values += np.median(patch, axis=(1, 2))[:, None, None] * weight
        weights += weight
    return field + mask * (values / weights - field)


def warp(image, coords):
    return np.stack([sample(c, coords, 3) for c in image.transpose(2, 0, 1)], axis=-1).astype('f')


def align(plan):
    h, w = plan['height'], plan['width']
    motion = plan['motion']
    n, region = motion['frames'], motion.get('region')
    prev = np.fromfile('previous.rgb', np.uint8).reshape(3, h, w, 3)
    following = np.fromfile('next.rgb', np.uint8).reshape(n+1, h, w, 3)
    ref = luma(prev[-1])
    diff = np.abs(ref - luma(following[0]))
    # Conservative refusal for large cuts. A small difference does not prove continuity.
    if diff.mean() > 18 or (diff > 45).mean() > .12:
        raise SystemExit("画面变化过大，请核对剪点、机位与动作，必要时补拍")
    v0 = -smooth(.25*flow(ref, luma(prev[0])) + .5*flow(ref, luma(prev[1])), 4)
    end = flow(ref, luma(following[n-1]))
    grid = np.indices(end.shape[1:], dtype='f')
    velocity = flow(luma(following[n-1]), luma(following[n])) * .5
    v1 = smooth(sample_field(velocity, grid + end/2), 3)
    full = np.indices((h, w), dtype='f')
    with open('aligned.rgb', 'xb') as output:
        for i in range(n-1):
            track = flow(ref, luma(following[i]))
            t = (i+1)/n
            # Cubic Hermite from the last visible frame to an untouched real frame.
            target = ramp(t)*end + n*t*(1-t)*((1-t)*v0 - t*v1)
            shift = constrain(smooth(target-track, 5.5), grid, region)
            if np.percentile(np.hypot(*shift), 99) > min(h, w)*.045:
                raise SystemExit("局部位移过大，停止变形，请改剪点或补拍")
            target = constrain(smooth(target, 2.5), grid, region)
            disp = target
            for _ in range(3):
                disp = sample_field(target, grid - disp/2)
            adjust = sample_field(shift, grid - disp/2)
            frame = warp(following[i], full - resize(adjust, (h, w)))
            weight = 1 - ramp((i+1) / min(5.5, n*.5))
            if weight > 0:
                frame += weight * (warp(prev[-1], full - resize(disp, (h, w))) - frame)
            np.clip(frame+.5, 0, 255).astype(np.uint8).tofile(output)


RATE = 48000


def pcm(name, count):
    data = np.fromfile(name + '.f32', '<f4').reshape(-1, 2)
    if len(data) < count - 240 or not np.isfinite(data).all():
        raise SystemExit("所选原声不足，请核对实际音轨时长")
    return np.pad(data[:count], ((0, max(0, count-len(data))), (0, 0)))


def patch(plan):
    sound, cut = plan['sound'], plan['next']
    start = round((sound['start']-cut['trimIn'])*RATE)
    end = round((sound['end']-cut['trimIn'])*RATE)
    source = pcm('original', cut['frames'] * 2000)
    room = pcm('room', round((sound['roomEnd']-sound['roomStart'])*RATE))
    if np.max(np.abs(room)) < 1e-6:
        raise SystemExit("底声取样为静音，请另选一段真实环境声")
    room = signal.sosfiltfilt(signal.butter(2, [85, 11000], 'bandpass', fs=RATE, output='sos'), room, axis=0)
    # The room sample is never time-stretched. Add overlapping equal-power joins.
    bed = np.zeros((end-start, 2))
    overlap = min(len(room)//4, round(.24*RATE))
    fade = np.sin(np.linspace(0, np.pi/2, overlap))[:, None]
    for pos in range(0, len(bed), len(room)-overlap):
        count = min(len(bed)-pos, len(room))
        segment = room[:count].copy()
        if pos:
            segment[:overlap] *= fade[:count]
        if count == len(room) and pos+count < len(bed):
            segment[-overlap:] *= fade[::-1]
        bed[pos:pos+count] += segment
        if pos+count >= len(bed):
            break
    bed *= 10**(sound['roomGainDb']/20)
    for detail in sound.get('preserve', []):
        lo = round((detail['start']-cut['trimIn'])*RATE)
        hi = round((detail['end']-cut['trimIn'])*RATE)
        layer = signal.sosfiltfilt(signal.butter(2, [340, 7700], 'bandpass', fs=RATE, output='sos'),
                                   source[lo:hi], axis=0)
        for view, length in [(layer, detail['fadeIn']), (layer[::-1], detail['fadeOut'])]:
            n = round(length*RATE)
            view[:n] *= ramp(np.linspace(0, 1, n))[:, None]
        bed[lo-start:hi-start] += layer * 10**(detail['gainDb']/20)
    fx = sound.get('effect')
    if fx:
        effect = pcm('effect', round((fx['end']-fx['start'])*RATE))
        count = round(len(effect)*fx['stretch'])
        offset = round((fx['at']-sound['start'])*RATE)
        count = min(count, len(bed)-offset)
        effect = signal.resample(effect, count, axis=0)
        f = min(count//4, round(.065*RATE))
        fade = ramp(np.linspace(0, 1, f))[:, None]
        effect[:f] *= fade
        effect[-f:] *= fade[::-1]
        bed[offset:offset+count] += effect * 10**(fx['gainDb']/20)
    f = min(len(bed)//4, round(.055*RATE))
    angle = np.full(len(bed), np.pi/2)
    if start:
        angle[:f] = np.linspace(0, np.pi/2, f)
    else:
        bed[:480] *= ramp(np.linspace(0, 1, 480))[:, None]
    if end < len(source):
        angle[-f:] = np.linspace(np.pi/2, 0, f)
    else:
        bed[-f:] *= ramp(np.linspace(1, 0, f))[:, None]
    mix = source[start:end] * np.cos(angle[:, None]) + bed * np.sin(angle[:, None])
    if not math.isfinite(float(np.max(np.abs(mix)))) or np.max(np.abs(mix)) > 1:
        raise SystemExit("补声可能削波，请降低环境声或拟音增益")
    source[start:end] = mix
    source.tofile('patched.f32')


if __name__ == '__main__':
    plan = json.loads(Path('plan.json').read_text(encoding='utf8'))
    if plan.get('motion'):
        align(plan)
    if plan.get('sound'):
        patch(plan)
