"""SlackとDiscordへの通知(どちらもWebhook)。"""

from __future__ import annotations

import json
import logging
import urllib.request
from typing import Callable

from .analysis import WINDOW_DAYS, Summary
from .retry import call_with_retry, describe_error

log = logging.getLogger(__name__)

DISCORD_LIMIT = 1900  # Discordは1通2,000文字まで
USER_AGENT = "review-insight-dashboard/1.0"


def build_message(summary: Summary, site_url: str = "") -> str | None:
    """通知文を作る。口コミが1件もなければ None(通知しない)。"""
    if not summary.total:
        return None
    rate = round(summary.recent_complaints / summary.recent_total * 100) if summary.recent_total else 0
    lines = [
        f"【口コミ分析】{summary.reference_date} 時点",
        f"直近{WINDOW_DAYS}日: 口コミ {summary.recent_total:,}件 / 不満 {summary.recent_complaints:,}件({rate}%)",
    ]
    if summary.recent_by_category:
        top = "、".join(f"{name} {count}件" for name, count in summary.recent_by_category[:3])
        lines.append(f"不満が多い点: {top}")
    for trend in summary.rising:
        lines.append(f"⚠ 増えている不満: {trend.category}(前の{WINDOW_DAYS}日 {trend.previous}件 → {trend.recent}件)")
    if site_url:
        lines.append(f"画面: {site_url}")
    return "\n".join(lines)


def http_post_json(url: str, payload: dict, timeout: float = 15.0) -> None:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout):
        pass


def send(
    text: str,
    *,
    slack_url: str = "",
    discord_url: str = "",
    post_json: Callable[[str, dict], None] = http_post_json,
    sleep: Callable[[float], None] | None = None,
) -> list[str]:
    """登録されている宛先すべてに送る。送れなかった宛先の名前を返す。"""
    targets = []
    if slack_url:
        targets.append(("Slack", slack_url, {"text": text}))
    if discord_url:
        content = text if len(text) <= DISCORD_LIMIT else text[:DISCORD_LIMIT] + "\n…(以下省略)"
        targets.append(("Discord", discord_url, {"content": content}))
    if not targets:
        log.info("通知先が未登録のため、通知は送りません")
        return []

    retry_options = {"sleep": sleep} if sleep else {}
    failed: list[str] = []
    for name, url, payload in targets:
        try:
            call_with_retry(lambda: post_json(url, payload), **retry_options)
            log.info("%s に通知しました", name)
        except Exception as error:  # noqa: BLE001 - 通知の失敗で全体を止めない
            log.error("%s への通知に失敗しました(%s)", name, describe_error(error))
            failed.append(name)
    return failed
