"""반복 업무의 시각 계산. 시각은 서버가 켜진 PC 의 시간대를 따른다."""
import datetime as dt

GRACE = dt.timedelta(minutes=30)   # 서버가 잠깐 꺼져 있었어도 이 안이면 시작한다. 더 늦으면 그날은 건너뛴다


def planned(at_time: str, now: dt.datetime) -> dt.datetime:
    hour, minute = map(int, at_time.split(":"))
    return now.replace(hour=hour, minute=minute, second=0, microsecond=0)


def is_due(schedule: dict, now: dt.datetime) -> bool:
    """days 는 월요일이 0 이다."""
    if not schedule["enabled"] or now.weekday() not in schedule["days"] or schedule["last_date"] == now.date():
        return False
    return dt.timedelta(0) <= now - planned(schedule["at_time"], now) <= GRACE


def already_passed(at_time: str, now: dt.datetime) -> dt.date | None:
    """오늘 시각이 이미 지났으면 오늘 날짜. 만들거나 다시 켜자마자 시작하는 일을 막는 데 쓴다."""
    return now.date() if now >= planned(at_time, now) else None
