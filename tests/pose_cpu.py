"""Optional numerical tests in the pose profile's isolated Python, no models or GPU."""
from pathlib import Path
import sys
import unittest

import numpy as np
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'studio'))
from pose import compare, field, pin, region, schedule


class PoseGeometry(unittest.TestCase):
    def setUp(self):
        self.size = (320, 192)
        self.box = np.array([75., 42., 80., 90.])
        self.base = np.zeros((17, 3))
        self.base[9] = [115., 72., .9]

    def test_mask_and_warp_follow_joint_only(self):
        new = self.base.copy()
        new[9, 0] += 13
        shift, count, err = field(self.size, self.box, new, self.base, [9], .9)
        self.assertEqual(count, 1)
        self.assertEqual(err, 13)
        self.assertTrue(-13 < shift[9, 16, 0] < -5)
        self.assertTrue(abs(shift[-1, -1, 0]) < 1e-4)
        mask = region(self.size, self.box, [new, self.base], [9], dict(part='arms', padding=.12))
        self.assertGreater(mask[72, 128], 200)
        self.assertEqual(mask[0, 0], 0)
        new[9, 2] = .1
        self.assertFalse(field(self.size, self.box, new, self.base, [9], 1)[0].any())

    def test_occlusion_does_not_count_as_progress(self):
        track = np.stack([self.base]*3)
        new = track.copy()
        new[1, 9, 2] = .1
        new[2, 9, 0] += 4
        check = compare(track, track, new, np.stack([self.box]*3), [1, 2], [9])
        self.assertEqual(check, dict(samples=1, frames=1, beforePx=0, afterPx=4))
        self.assertIsNone(compare(track, track, new, np.stack([self.box]*3), [1], [9])['afterPx'])

    def test_time_alignment_and_sparse_pins(self):
        n = 56
        track = np.zeros((n, 17, 3))
        boxes = np.stack([self.box]*n)
        a = np.stack([np.full((48, 80), 4*i, 'uint8') for i in range(n)])
        times = schedule(track, track, [a, np.roll(a, -3, axis=0)], boxes, [9], dict(align=.9), int)
        self.assertEqual((times[0], times[-1]), (0, 55))
        self.assertTrue((np.diff(times) >= 0).all())
        self.assertLess(times[20], 19)
        times = schedule(track, track, None, boxes, [9], dict(align=1, beats=[dict(frame=55, takeFrame=53)]), int)
        self.assertEqual(times[-1], 53)
        pin(track, [dict(joint='leftWrist', frame=i, x=x, y=.5) for i,x in [(0,.1),(4,.3),(30,.8)]], int, self.size, None)
        self.assertAlmostEqual(track[2, 9, 0], 64)
        self.assertEqual(track[18, 9, 2], 0)


if __name__ == '__main__':
    unittest.main()
