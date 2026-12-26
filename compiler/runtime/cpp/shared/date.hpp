#pragma once

#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <optional>
#include <string>
#include <variant>

#include "string.hpp"

namespace gs {

/**
 * A Date: a number of milliseconds since the Unix epoch. Like an array it is a handle: `const e = d`
 * is the same date, and `e.setTime(0)` is seen through both.
 * As in JavaScript, getHours() and the like are in the time zone of the machine (TZ), getUTCHours()
 * and the like are not.
 */
class Date {
public:
  static double now() {
    auto now = std::chrono::system_clock::now();
    auto millis = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch());
    return static_cast<double>(millis.count());
  }

  Date() { put(now()); }
  explicit Date(double ms) { put(std::trunc(ms)); }
  Date(double year, double month, double day = 1, double hours = 0, double minutes = 0,
       double seconds = 0, double ms = 0) {
    put(fromLocal(utc(year, month, day, hours, minutes, seconds, ms)));
  }

  static double UTC(double year, double month, double day = 1, double hours = 0, double minutes = 0,
                    double seconds = 0, double ms = 0) {
    return utc(year, month, day, hours, minutes, seconds, ms);
  }

  // A date as text: 2024-02-29, 2024-02-29T12:30:15.250Z, with or without the time, the fraction and the Z
  explicit Date(const String& text) { put(parse(text)); }
  static double parse(const String& text) {
    std::string s;
    for (size_t i = 0; i < text.length(); i++) s += (char)text.charCodeAt(i);
    int y = 0, mo = 1, d = 1, h = 0, mi = 0, sec = 0, frac = 0, n = 0;
    int got = std::sscanf(s.c_str(), "%d-%d-%d%n", &y, &mo, &d, &n);
    if (got < 1) return std::nan("");
    if (got == 1) { mo = 1; d = 1; }
    if (got == 2) d = 1;
    size_t at = s.find_first_of("T ");
    bool local = at != std::string::npos;
    double offset = 0;
    if (at != std::string::npos) {
      size_t zone = s.find_first_of("Z+-", at);
      if (zone != std::string::npos) {
        local = false;
        int zh = 0, zm = 0;
        if (s[zone] != 'Z' && std::sscanf(s.c_str() + zone + 1, "%2d:%2d", &zh, &zm) >= 1)
          offset = (s[zone] == '+' ? 1 : -1) * (zh * 60 + zm) * 60000.0;
      }
      int g = std::sscanf(s.c_str() + at + 1, "%d:%d:%d", &h, &mi, &sec);
      if (g < 2) return std::nan("");
      size_t dot = s.find('.', at);
      if (dot != std::string::npos) {
        int digits = 0; frac = 0;
        for (size_t i = dot + 1; i < s.size() && s[i] >= '0' && s[i] <= '9'; i++, digits++)
          if (digits < 3) frac = frac * 10 + (s[i] - '0');
        while (digits++ < 3) frac *= 10;
      }
    }
    double ms = utc(y, mo - 1, d, h, mi, sec, frac);
    return local ? fromLocal(ms) : ms - offset;
  }

  // What a setter is not told of stays as it is
  double setFullYear(double year, std::optional<double> month = {}, std::optional<double> day = {}) const {
    return setLocal(year, month.value_or(getMonth()), day.value_or(getDate()), timeOf(local()));
  }
  double setMonth(double month, std::optional<double> day = {}) const {
    return setLocal(getFullYear(), month, day.value_or(getDate()), timeOf(local()));
  }
  double setDate(double day) const { return setLocal(getFullYear(), getMonth(), day, timeOf(local())); }
  double setHours(double h, std::optional<double> m = {}, std::optional<double> s = {}, std::optional<double> ms = {}) const {
    return setLocalTime(h, m.value_or(getMinutes()), s.value_or(getSeconds()), ms.value_or(getMilliseconds()));
  }
  double setMinutes(double m, std::optional<double> s = {}, std::optional<double> ms = {}) const {
    return setLocalTime(getHours(), m, s.value_or(getSeconds()), ms.value_or(getMilliseconds()));
  }
  double setSeconds(double s, std::optional<double> ms = {}) const {
    return setLocalTime(getHours(), getMinutes(), s, ms.value_or(getMilliseconds()));
  }
  double setMilliseconds(double ms) const { return setLocalTime(getHours(), getMinutes(), getSeconds(), ms); }
  double setUTCFullYear(double year, std::optional<double> month = {}, std::optional<double> day = {}) const {
    return setUTC(year, month.value_or(getUTCMonth()), day.value_or(getUTCDate()), timeOf(millis()));
  }
  double setUTCMonth(double month, std::optional<double> day = {}) const {
    return setUTC(getUTCFullYear(), month, day.value_or(getUTCDate()), timeOf(millis()));
  }
  double setUTCDate(double day) const { return setUTC(getUTCFullYear(), getUTCMonth(), day, timeOf(millis())); }
  double setUTCHours(double h, std::optional<double> m = {}, std::optional<double> s = {}, std::optional<double> ms = {}) const {
    return setUTCTime(h, m.value_or(getUTCMinutes()), s.value_or(getUTCSeconds()), ms.value_or(getUTCMilliseconds()));
  }
  double setUTCMinutes(double m, std::optional<double> s = {}, std::optional<double> ms = {}) const {
    return setUTCTime(getUTCHours(), m, s.value_or(getUTCSeconds()), ms.value_or(getUTCMilliseconds()));
  }
  double setUTCSeconds(double s, std::optional<double> ms = {}) const {
    return setUTCTime(getUTCHours(), getUTCMinutes(), s, ms.value_or(getUTCMilliseconds()));
  }
  double setUTCMilliseconds(double ms) const { return setUTCTime(getUTCHours(), getUTCMinutes(), getUTCSeconds(), ms); }

  /** The same date, not one of the same time */
  bool operator==(const Date& other) const { return at_ == other.at_; }
  const void* identity() const { return &*at_; }
  /** `a < b` is of their times */
  friend bool operator<(const Date& a, const Date& b) { return a.getTime() < b.getTime(); }
  friend bool operator>(const Date& a, const Date& b) { return a.getTime() > b.getTime(); }
  friend bool operator<=(const Date& a, const Date& b) { return a.getTime() <= b.getTime(); }
  friend bool operator>=(const Date& a, const Date& b) { return a.getTime() >= b.getTime(); }

  double getTime() const { return millis(); }
  double valueOf() const { return millis(); }
  double getFullYear() const { return civil(local()).year; }
  double getMonth() const { return civil(local()).month - 1; }
  double getDate() const { return civil(local()).day; }
  double getDay() const { return weekday(local()); }
  double getHours() const { return std::floor(timeOf(local()) / 3600000.0); }
  double getMinutes() const { return std::fmod(std::floor(timeOf(local()) / 60000.0), 60); }
  double getSeconds() const { return std::fmod(std::floor(timeOf(local()) / 1000.0), 60); }
  double getMilliseconds() const { return std::fmod(timeOf(local()), 1000); }
  double getUTCFullYear() const { return civil(millis()).year; }
  double getUTCMonth() const { return civil(millis()).month - 1; }
  double getUTCDate() const { return civil(millis()).day; }
  double getUTCDay() const { return weekday(millis()); }
  double getUTCHours() const { return std::floor(timeOf(millis()) / 3600000.0); }
  double getUTCMinutes() const { return std::fmod(std::floor(timeOf(millis()) / 60000.0), 60); }
  double getUTCSeconds() const { return std::fmod(std::floor(timeOf(millis()) / 1000.0), 60); }
  double getUTCMilliseconds() const { return std::fmod(timeOf(millis()), 1000); }
  double getTimezoneOffset() const { return -offsetAt(millis()) / 60000.0; }

  double setTime(double ms) const { return put(std::trunc(ms)); }

  String toISOString() const {
    Civil c = civil(millis());
    double t = timeOf(millis());
    char buffer[48];
    std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", (int)c.year, (int)c.month,
                  (int)c.day, (int)(t / 3600000), (int)std::fmod(t / 60000, 60), (int)std::fmod(t / 1000, 60),
                  (int)std::fmod(t, 1000));
    return String(buffer);
  }
  String toJSON() const { return toISOString(); }
  String toString() const { return toISOString(); }

private:
  struct Instant { double ms = 0; };
  detail::ArrayMemory::Handle<Instant> at_;

  /** The time of a new date, or a change to it */
  double put(double ms) const { return at_->ms = ms; }
  double millis() const { return at_->ms; }

  struct Civil { double year, month, day; };

  /** How far ahead of UTC the machine's time zone is at an instant, in milliseconds */
  static double offsetAt(double ms) {
    if (std::isnan(ms)) return ms;
    std::time_t seconds = static_cast<std::time_t>(std::floor(ms / 1000.0));
    std::tm parts{};
#ifdef _WIN32
    // (no tm_gmtoff: what the clock shows, read as if it were UTC, says how far ahead it is.
    // Windows knows no time before 1970, which takes the offset of 1970)
    if (localtime_s(&parts, &seconds) != 0) {
      seconds = 86400;
      localtime_s(&parts, &seconds);
    }
    return static_cast<double>(_mkgmtime(&parts) - seconds) * 1000.0;
#else
    localtime_r(&seconds, &parts);
    return static_cast<double>(parts.tm_gmtoff) * 1000.0;
#endif
  }
  /** The instant at which the machine's clock shows a time (given as if it were UTC) */
  static double fromLocal(double wall) {
    double guess = wall - offsetAt(wall);
    return wall - offsetAt(guess);
  }
  double local() const { return millis() + offsetAt(millis()); }

  double setLocal(double year, double month, double day, double time) const {
    return put(fromLocal(utc(year, month, day, 0, 0, 0, 0) + time));
  }
  double setUTC(double year, double month, double day, double time) const {
    return put(utc(year, month, day, 0, 0, 0, 0) + time);
  }
  double setLocalTime(double h, double m, double s, double ms) const {
    double day = std::floor(local() / 86400000.0) * 86400000.0;
    return put(fromLocal(day + h * 3600000.0 + m * 60000.0 + s * 1000.0 + ms));
  }
  double setUTCTime(double h, double m, double s, double ms) const {
    return put(std::floor(millis() / 86400000.0) * 86400000.0 + h * 3600000.0 + m * 60000.0 + s * 1000.0 + ms);
  }

  static double timeOf(double ms) {
    double t = std::fmod(ms, 86400000.0);
    return t < 0 ? t + 86400000.0 : t;
  }
  static double weekday(double ms) {
    double d = std::fmod(std::floor(ms / 86400000.0) + 4, 7);
    return d < 0 ? d + 7 : d;
  }

  // Days since the epoch to a civil date (Howard Hinnant's algorithm)
  static Civil civil(double ms) {
    long long z = (long long)std::floor(ms / 86400000.0) + 719468;
    long long era = (z >= 0 ? z : z - 146096) / 146097;
    long long doe = z - era * 146097;
    long long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    long long y = yoe + era * 400;
    long long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    long long mp = (5 * doy + 2) / 153;
    long long d = doy - (153 * mp + 2) / 5 + 1;
    long long m = mp < 10 ? mp + 3 : mp - 9;
    return {(double)(y + (m <= 2)), (double)m, (double)d};
  }

  static double utc(double year, double month, double day, double hours, double minutes, double seconds,
                    double ms) {
    long long y = (long long)year + (long long)std::floor(month / 12);
    long long m = (long long)month - (long long)std::floor(month / 12) * 12 + 1;
    y -= m <= 2;
    long long era = (y >= 0 ? y : y - 399) / 400;
    long long yoe = y - era * 400;
    long long doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5;
    long long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    double days = (double)(era * 146097 + doe - 719468) + (day - 1);
    return days * 86400000.0 + hours * 3600000.0 + minutes * 60000.0 + seconds * 1000.0 + ms;
  }
};

/** Number(date) is its time */
inline double toNumber(const Date& date) { return date.getTime(); }

template<typename... Ts> class Union;

/** new Date(v) of what may be a date, which makes another of the same time */
inline Date newDate(const Date& date) { return Date(date.getTime()); }
inline Date newDate(double ms) { return Date(ms); }
inline Date newDate(const String& text) { return Date(text); }
template<typename... Ts>
Date newDate(const Union<Ts...>& value) {
  return std::visit([](const auto& held) { return newDate(held); }, static_cast<const std::variant<Ts...>&>(value));
}

} // namespace gs

template<>
struct std::hash<gs::Date> {
  std::size_t operator()(const gs::Date& date) const { return std::hash<const void*>{}(date.identity()); }
};
