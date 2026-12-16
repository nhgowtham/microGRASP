"""Orientation conventions: conversions into the ADR 0002 quaternion."""

import numpy as np
import numpy.typing as npt


def quaternions_from_bunge_euler(euler_rad: npt.NDArray[np.floating]) -> npt.NDArray[np.float64]:
    """Convert passive Bunge (ZXZ) Euler angles to ADR 0002 quaternions.

    euler_rad: (N, 3) (phi1, Phi, phi2) in radians. Returns (N, 4) float64.
    Rowenhorst et al. (2015), doi:10.1088/0965-0393/23/8/083501, with P = -1 as in DAMASK.
    """
    euler = np.asarray(euler_rad, dtype=np.float64)
    phi1, big_phi, phi2 = euler[:, 0], euler[:, 1], euler[:, 2]
    sigma = (phi1 + phi2) / 2
    delta = (phi1 - phi2) / 2
    c = np.cos(big_phi / 2)
    s = np.sin(big_phi / 2)
    quats = np.stack(
        [c * np.cos(sigma), s * np.cos(delta), s * np.sin(delta), c * np.sin(sigma)], axis=1
    )
    return np.where(quats[:, :1] < 0, -quats, quats)


def bunge_euler_from_quaternions(quats: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    """Convert ADR 0002 quaternions to passive Bunge (ZXZ) Euler angles.

    quats: (N, 4) float64. Returns (N, 3) (phi1, Phi, phi2) in radians, each in [0, 2 pi).
    Rowenhorst et al. (2015), doi:10.1088/0965-0393/23/8/083501, eq. A.13 with P = -1.
    """
    q0, q1, q2, q3 = (quats[:, i] for i in range(4))
    q03 = q0**2 + q3**2
    q12 = q1**2 + q2**2
    chi = np.sqrt(q03 * q12)
    general = chi > 1e-12
    safe_chi = np.where(general, chi, 1.0)
    phi1 = np.arctan2((q1 * q3 + q0 * q2) / safe_chi, (q0 * q1 - q2 * q3) / safe_chi)
    big_phi = np.arctan2(2 * chi, q03 - q12)
    phi2 = np.arctan2((q1 * q3 - q0 * q2) / safe_chi, (q2 * q3 + q0 * q1) / safe_chi)
    # chi = 0: Phi is 0 or pi, only phi1 + phi2 (or phi1 - phi2) is defined; put it all in phi1.
    phi1_degenerate = np.where(
        q12 < 1e-12, np.arctan2(2 * q0 * q3, q0**2 - q3**2), np.arctan2(2 * q1 * q2, q1**2 - q2**2)
    )
    euler = np.stack(
        [np.where(general, phi1, phi1_degenerate), big_phi, np.where(general, phi2, 0.0)], axis=1
    )
    return np.mod(euler, 2 * np.pi)
