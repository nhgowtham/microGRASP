"""Tests for the local helper (`micrograsp serve`): raw files in, cached Bundles out."""

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

# stand_in_runner is a fixture, used by name.
from ebsd_stacks import write_bruker_h5ebsd, write_ctf
from micrograsp.server import as_the_user_names_it, make_server
from test_convert_ebsd import stand_in_runner, write_stack  # noqa: F401  # pyright: ignore[reportUnusedImport]
from test_convert_meshes import write_voronoi_dream3d

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
# The web app as hosted on GitHub Pages.
PAGE_ORIGIN = "http://localhost:5173"


@contextmanager
def running_helper(cache_dir: Path, micrograsp_version: str) -> Generator[str]:
    """Run the helper on a free localhost port; yield its base URL."""
    server = make_server(cache_dir, micrograsp_version, port=0)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def post_raw_file(helper_url: str, source: Path) -> dict[str, Any]:
    """Send a raw file to the helper the way the web app does; return its JSON answer."""
    request = urllib.request.Request(
        f"{helper_url}/convert?name={source.name}",
        data=source.read_bytes(),
        headers={"Content-Type": "application/octet-stream", "Origin": PAGE_ORIGIN},
        method="POST",
    )
    with urllib.request.urlopen(request) as response:
        assert response.headers["Access-Control-Allow-Origin"] == PAGE_ORIGIN
        answer: dict[str, Any] = json.load(response)
    return answer


def test_converting_the_same_file_twice_serves_the_second_from_the_cache(tmp_path: Path) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        first = post_raw_file(helper_url, EXAMPLE)
        second = post_raw_file(helper_url, EXAMPLE)
        with urllib.request.urlopen(f"{helper_url}{second['bundle']}grains.json") as response:
            grain_table = json.load(response)

    assert first["cached"] is False
    assert second["cached"] is True
    assert second["bundle"] == first["bundle"]
    assert grain_table["metadata"]["source_file"] == EXAMPLE.name


def test_the_light_mesh_of_a_converted_bundle_is_served(tmp_path: Path) -> None:
    write_voronoi_dream3d(tmp_path / "voronoi.dream3d")
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        answer = post_raw_file(helper_url, tmp_path / "voronoi.dream3d")
        with urllib.request.urlopen(f"{helper_url}{answer['bundle']}scene_light.glb") as response:
            content_type = response.headers["Content-Type"]
            magic = response.read(4)

    assert (content_type, magic) == ("model/gltf-binary", b"glTF")


def test_a_different_micrograsp_version_misses_the_cache(tmp_path: Path) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        post_raw_file(helper_url, EXAMPLE)
    with running_helper(tmp_path / "cache", "0.2.0") as helper_url:
        after_upgrade = post_raw_file(helper_url, EXAMPLE)

    assert after_upgrade["cached"] is False


def preflight(helper_url: str, origin: str) -> Any:
    """Ask the helper, as a browser does, whether a page on origin may post a file; the headers."""
    request = urllib.request.Request(
        f"{helper_url}/convert?name=scan.dream3d",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
            "Access-Control-Request-Private-Network": "true",
        },
        method="OPTIONS",
    )
    try:
        with urllib.request.urlopen(request) as response:
            return response.headers
    except urllib.error.HTTPError as error:
        return error.headers


@pytest.mark.parametrize(
    "origin", [PAGE_ORIGIN, "http://127.0.0.1:4173", "http://localhost", "http://127.0.0.1"]
)
def test_the_web_app_on_its_own_origins_may_post_files(tmp_path: Path, origin: str) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        headers = preflight(helper_url, origin)

    assert headers["Access-Control-Allow-Origin"] == origin
    assert "POST" in headers["Access-Control-Allow-Methods"]
    assert "content-type" in headers["Access-Control-Allow-Headers"].lower()
    assert headers["Access-Control-Allow-Private-Network"] == "true"


# Pages the user may visit while the helper runs, including look-alikes of the allowed origins.
FOREIGN_ORIGINS = [
    "https://example.org",
    # The web app is no longer published on GitHub Pages.
    "https://nhgowtham.github.io",
    "https://nhgowtham.github.io.example.org",
    "https://other.github.io",
    "http://localhost.example.org",
    "http://127.0.0.1.example.org:5173",
    "null",
]


@pytest.mark.parametrize("origin", FOREIGN_ORIGINS)
def test_a_page_on_another_origin_gets_no_permission_to_post(tmp_path: Path, origin: str) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        headers = preflight(helper_url, origin)

    assert headers["Access-Control-Allow-Origin"] is None
    assert headers["Access-Control-Allow-Methods"] is None
    assert headers["Access-Control-Allow-Private-Network"] is None


def test_a_file_posted_from_another_origin_is_refused_unconverted(tmp_path: Path) -> None:
    # A text/plain POST needs no preflight, so the helper itself must refuse it.
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        request = urllib.request.Request(
            f"{helper_url}/convert?name={EXAMPLE.name}",
            data=EXAMPLE.read_bytes(),
            headers={"Content-Type": "text/plain", "Origin": "https://example.org"},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request)

    assert refused.value.code == 403
    assert refused.value.headers["Access-Control-Allow-Origin"] is None
    assert [path.name for path in (tmp_path / "cache").iterdir()] == []


def test_a_file_the_core_cannot_read_is_refused_with_the_reason(tmp_path: Path) -> None:
    source = tmp_path / "notes.txt"
    source.write_text("not a Microstructure")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        try:
            post_raw_file(helper_url, source)
        except urllib.error.HTTPError as error:
            status, reason = error.code, error.read().decode()
            cors = error.headers["Access-Control-Allow-Origin"]
        else:
            raise AssertionError("the helper accepted a text file")

    assert status == 422
    assert reason.startswith("notes.txt: unsupported file type '.txt'")
    assert cors == PAGE_ORIGIN


def post_slice_stack(
    helper_url: str, folder: Path, slice_spacing_um: float, threshold_deg: float = 5.0
) -> list[dict[str, Any]]:
    """Send a folder's slices to the helper the way the web app does; return its answer lines.

    The body is a one-line JSON manifest (folder name, files and sizes, settings) followed by
    the files' bytes in that order.
    """
    slices = sorted(folder.iterdir())
    manifest = {
        "name": folder.name,
        "files": [{"name": path.name, "size": path.stat().st_size} for path in slices],
        "slice_spacing_um": slice_spacing_um,
        "threshold_deg": threshold_deg,
    }
    body = json.dumps(manifest).encode() + b"\n" + b"".join(path.read_bytes() for path in slices)
    request = urllib.request.Request(
        f"{helper_url}/reconstruct",
        data=body,
        headers={"Content-Type": "application/octet-stream", "Origin": PAGE_ORIGIN},
        method="POST",
    )
    with urllib.request.urlopen(request) as response:
        assert response.headers["Access-Control-Allow-Origin"] == PAGE_ORIGIN
        return [json.loads(line) for line in response.read().decode().splitlines()]


@pytest.mark.usefixtures("stand_in_runner")
def test_a_slice_stack_upload_is_reconstructed_into_a_bundle(tmp_path: Path) -> None:
    write_stack(tmp_path / "nickel_stack")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *_, answer = post_slice_stack(helper_url, tmp_path / "nickel_stack", slice_spacing_um=1.5)
        with urllib.request.urlopen(f"{helper_url}{answer['bundle']}grains.json") as response:
            metadata = json.load(response)["metadata"]

    assert answer["cached"] is False
    assert metadata["source_file"] == "nickel_stack"
    assert metadata["reconstruction"]["slice_spacing_um"] == 1.5
    assert metadata["reconstruction"]["misorientation_threshold_deg"] == 5.0
    assert metadata["reconstruction"]["source_files"] == [
        "scan_1.ctf", "scan_2.ctf", "scan_3.ctf", "scan_10.ctf",
    ]  # fmt: skip


@pytest.mark.usefixtures("stand_in_runner")
def test_an_h5ebsd_file_upload_is_reconstructed_into_a_bundle_of_its_scans(tmp_path: Path) -> None:
    (tmp_path / "bruker").mkdir()
    write_bruker_h5ebsd(tmp_path / "bruker" / "nickel.h5", scans=4)

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *steps, answer = post_slice_stack(helper_url, tmp_path / "bruker", slice_spacing_um=1.5)
        with urllib.request.urlopen(f"{helper_url}{answer['bundle']}grains.json") as response:
            metadata = json.load(response)["metadata"]

    assert steps == [{"step": "reconstructing"}, {"step": "meshing"}, {"step": "bundle"}]
    assert metadata["source_file"] == "nickel.h5"
    assert metadata["reconstruction"]["scans"] == ["Scan 1", "Scan 2", "Scan 3", "Scan 4"]
    assert metadata["spacing_um"] == [0.5, 0.5, 1.5]


def test_an_h5ebsd_file_sent_to_convert_is_answered_as_a_slice_stack_unconverted(
    tmp_path: Path,
) -> None:
    # The web app cannot tell a Bruker .hdf5 from a DAMASK one, so it may send either here.
    write_bruker_h5ebsd(tmp_path / "nickel.hdf5", scans=4)

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        answer = post_raw_file(helper_url, tmp_path / "nickel.hdf5")

    assert answer == {"slice_stack": True}
    assert [path.name for path in (tmp_path / "cache").iterdir()] == []


@pytest.mark.usefixtures("stand_in_runner")
def test_an_h5ebsd_file_of_one_scan_is_refused_with_the_reason_naming_the_users_file(
    tmp_path: Path,
) -> None:
    (tmp_path / "bruker").mkdir()
    write_bruker_h5ebsd(tmp_path / "bruker" / "map.h5", scans=1)

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *_, answer = post_slice_stack(helper_url, tmp_path / "bruker", slice_spacing_um=1.5)

    assert answer["error"].startswith("map.h5: a single 2D EBSD map")


def test_a_second_helper_cannot_take_the_port_of_a_running_one(tmp_path: Path) -> None:
    # The web app finds the helper by its port, so two helpers on one port would race silently.
    # On Windows SO_REUSEADDR alone would let the second bind it.
    first = make_server(tmp_path / "cache", "0.1.0", port=0)
    try:
        with pytest.raises(OSError):
            make_server(tmp_path / "cache", "0.1.0", port=first.server_address[1])
    finally:
        first.server_close()


@pytest.mark.usefixtures("stand_in_runner")
def test_a_slice_stack_upload_reports_each_step_before_the_bundle(tmp_path: Path) -> None:
    write_stack(tmp_path / "nickel_stack")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *steps, answer = post_slice_stack(helper_url, tmp_path / "nickel_stack", 1.5)

    assert steps == [{"step": "reconstructing"}, {"step": "meshing"}, {"step": "bundle"}]
    assert "bundle" in answer


@pytest.mark.usefixtures("stand_in_runner")
def test_uploading_the_same_slices_again_hits_the_cache_unless_a_setting_changed(
    tmp_path: Path,
) -> None:
    write_stack(tmp_path / "nickel_stack")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        first = post_slice_stack(helper_url, tmp_path / "nickel_stack", 1.5)
        again = post_slice_stack(helper_url, tmp_path / "nickel_stack", 1.5)
        other_spacing = post_slice_stack(helper_url, tmp_path / "nickel_stack", 2.0)

    assert again == [{"bundle": first[-1]["bundle"], "cached": True}]
    assert other_spacing[-1]["cached"] is False
    assert other_spacing[-1]["bundle"] != first[-1]["bundle"]


@pytest.mark.usefixtures("stand_in_runner")
def test_a_single_2d_map_is_refused_with_the_reason_naming_the_users_folder(
    tmp_path: Path,
) -> None:
    (tmp_path / "one_map").mkdir()
    write_ctf(tmp_path / "one_map" / "scan_1.ctf")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *_, answer = post_slice_stack(helper_url, tmp_path / "one_map", 1.5)

    assert answer["error"].startswith("one_map/scan_1.ctf: a single 2D EBSD map")
    assert ".upload-" not in answer["error"]
    assert [path.name for path in (tmp_path / "cache").iterdir()] == []


def test_a_slice_stack_without_dream3d_is_refused_with_where_to_get_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PIPELINE_RUNNER", str(tmp_path / "no-such-PipelineRunner"))
    write_stack(tmp_path / "nickel_stack")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        *_, answer = post_slice_stack(helper_url, tmp_path / "nickel_stack", 1.5)

    assert "DREAM.3D 6.5" in answer["error"]
    assert "https://dream3d.bluequartz.net/Download/" in answer["error"]


def test_a_slice_stack_posted_from_another_origin_is_refused_unread(tmp_path: Path) -> None:
    write_stack(tmp_path / "nickel_stack")
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        request = urllib.request.Request(
            f"{helper_url}/reconstruct",
            data=b'{"name": "nickel_stack", "files": [], "slice_spacing_um": 1}\n',
            headers={"Content-Type": "text/plain", "Origin": "https://example.org"},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request)

    assert refused.value.code == 403
    assert [path.name for path in (tmp_path / "cache").iterdir()] == []


@pytest.mark.parametrize(
    "manifest",
    [
        b"not json\n",
        b'{"name": "../up", "files": [], "slice_spacing_um": 1}\n',
        b'{"name": "s", "files": [{"name": "a/b.ctf", "size": 0}], "slice_spacing_um": 1}\n',
        b'{"name": "s", "files": [{"name": "a.ctf", "size": 5}], "slice_spacing_um": 1}\n',
        b'{"name": "s", "files": [], "slice_spacing_um": 0}\n',
        b'{"name": "s", "files": [], "slice_spacing_um": 1, "threshold_deg": 200}\n',
    ],
)
def test_a_malformed_slice_stack_upload_is_refused(tmp_path: Path, manifest: bytes) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        request = urllib.request.Request(
            f"{helper_url}/reconstruct",
            data=manifest,
            headers={"Origin": PAGE_ORIGIN},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request)

    assert refused.value.code == 400
    assert refused.value.headers["Access-Control-Allow-Origin"] == PAGE_ORIGIN


def test_an_error_naming_a_file_inside_a_windows_upload_folder_shows_it_with_a_slash() -> None:
    folder = r"C:\Users\me\AppData\Local\micrograsp\.upload-x\slices\one_map"
    reason = f"{folder}\\scan_1.ctf: not a 3D stack; {folder} has one slice"
    assert as_the_user_names_it(reason, folder, "one_map", sep="\\") == (
        "one_map/scan_1.ctf: not a 3D stack; one_map has one slice"
    )
