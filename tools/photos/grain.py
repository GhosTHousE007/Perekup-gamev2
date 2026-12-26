# -*- coding: utf-8 -*-
"""Зерно в стёклах: лучей мало, стекло полупрозрачное — на просвет шумит. Гладим только там, где рябь сплошная: линии, номера и решётки не трогаем."""
import cv2, numpy as np


def smooth(a, b):
    """a — слой отражений (H×W×3, uint8), b — свет на краске (H×W, uint8). Только верхняя половина кадра: там стёкла и фон, а номера и решётки ниже."""
    n = a.shape[0]; k = np.clip((n * .50 - np.arange(n)) / (n * .04), 0, 1)[:, None].astype(np.float32)
    low = cv2.medianBlur(a, 5); r = np.abs(a.astype(np.int16) - low).max(2).astype(np.float32); mean = cv2.blur(r, (9, 9)); top = cv2.dilate(r, np.ones((9, 9), np.uint8))
    m = np.clip((mean - 2.) / 3., 0, 1) * np.clip((mean / np.maximum(top, 1) - .22) / .12, 0, 1); m = cv2.GaussianBlur(cv2.dilate(m, np.ones((5, 5), np.uint8)), (0, 0), 2) * k; m = np.clip(m * 1.3, 0, 1)
    soft = cv2.bilateralFilter(low, 7, 40, 3).astype(np.float32); lb = cv2.medianBlur(b, 5).astype(np.float32)
    return (a * (1 - m[..., None]) + soft * m[..., None] + .5).astype(np.uint8), (b * (1 - m) + lb * m + .5).astype(np.uint8), m
