#pragma once

#include <chrono>
#include <cmath>
#include <cstdio>
#include <string>

#include "string.hpp"

namespace gs {

/**
 * A Date: a number of milliseconds since the Unix epoch, held as a value.
 * The getters are the UTC ones, and so are the ones named for local time (the time zone is UTC).
 */
class Date {
public:
  static double now() {
    auto now = std::chrono::system_clock::now();
    auto millis = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch());
    return static_cast<double>(millis.count());
  }

  Date() : ms_(now()) {}
  explicit Date(double ms) : ms_(std::trunc(ms)) {}
  Date(double year, double month, double day = 1, double hours = 0, double minutes = 0,
       double seconds = 0, double ms = 0)
      : ms_(utc(year, month, day, hours, minutes, seconds, ms)) {}

  static double UTC(double year, double month, double day = 1, double hours = 0, double minutes = 0,
                    double seconds = 0, double ms = 0) {
    return utc(year, month, day, hours, minutes, seconds, ms);
  }

  // A date as text: 2024-02-29, 2024-02-29T12:30:15.250Z, with or without the time, the fraction and the Z
  explicit Date(const String& text) : ms_(parse(text)) {}
  static double parse(const String& text) {
    std::string s;
    for (size_t i = 0; i < text.length(); i++) s += (char)text.charCodeAt(i);
    int y = 0, mo = 1, d = 1, h = 0, mi = 0, sec = 0, frac = 0, n = 0;
    int got = std::sscanf(s.c_str(), "%d-%d-%d%n", &y, &mo, &d, &n);
    if (got < 1) return std::nan("");
    if (got == 1) { mo = 1; d = 1; }
    if (got == 2) d = 1;
    size_t at = s.find_first_of("T ");
    if (at != std::string::npos) {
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
    return utc(y, mo - 1, d, h, mi, sec, frac);
  }

  double setFullYear(double year) { return set(year, getMonth(), getDate()); }
  double setMonth(double month) { return set(getFullYear(), month, getDate()); }
  double setDate(double day) { return set(getFullYear(), getMonth(), day); }
  double setHours(double h) { return setTimeOfDay(h, getMinutes(), getSeconds(), getMilliseconds()); }
  double setMinutes(double m) { return setTimeOfDay(getHours(), m, getSeconds(), getMilliseconds()); }
  double setSeconds(double s) { return setTimeOfDay(getHours(), getMinutes(), s, getMilliseconds()); }
  double setMilliseconds(double ms) { return setTimeOfDay(getHours(), getMinutes(), getSeconds(), ms); }
  double setUTCFullYear(double v) { return setFullYear(v); }
  double setUTCMonth(double v) { return setMonth(v); }
  double setUTCDate(double v) { return setDate(v); }
  double setUTCHours(double v) { return setHours(v); }
  double setUTCMinutes(double v) { return setMinutes(v); }
  double setUTCSeconds(double v) { return setSeconds(v); }
  double setUTCMilliseconds(double v) { return setMilliseconds(v); }

  double getTime() const { return ms_; }
  double valueOf() const { return ms_; }
  double getFullYear() const { return civil().year; }
  double getMonth() const { return civil().month - 1; }
  double getDate() const { return civil().day; }
  double getDay() const {
    double days = std::floor(ms_ / 86400000.0);
    double d = std::fmod(days + 4, 7);
    return d < 0 ? d + 7 : d;
  }
  double getHours() const { return std::floor(timeOfDay() / 3600000.0); }
  double getMinutes() const { return std::fmod(std::floor(timeOfDay() / 60000.0), 60); }
  double getSeconds() const { return std::fmod(std::floor(timeOfDay() / 1000.0), 60); }
  double getMilliseconds() const { return std::fmod(timeOfDay(), 1000); }
  double getUTCFullYear() const { return getFullYear(); }
  double getUTCMonth() const { return getMonth(); }
  double getUTCDate() const { return getDate(); }
  double getUTCDay() const { return getDay(); }
  double getUTCHours() const { return getHours(); }
  double getUTCMinutes() const { return getMinutes(); }
  double getUTCSeconds() const { return getSeconds(); }
  double getUTCMilliseconds() const { return getMilliseconds(); }
  double getTimezoneOffset() const { return 0; }

  double setTime(double ms) { ms_ = std::trunc(ms); return ms_; }

  String toISOString() const {
    Civil c = civil();
    double t = timeOfDay();
    char buffer[48];
    std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", (int)c.year, (int)c.month,
                  (int)c.day, (int)(t / 3600000), (int)std::fmod(t / 60000, 60), (int)std::fmod(t / 1000, 60),
                  (int)std::fmod(t, 1000));
    return String(buffer);
  }
  String toJSON() const { return toISOString(); }
  String toString() const { return toISOString(); }

private:
  double ms_;

  double set(double year, double month, double day) {
    ms_ = utc(year, month, day, 0, 0, 0, 0) + timeOfDay();
    return ms_;
  }
  double setTimeOfDay(double h, double m, double s, double ms) {
    ms_ = std::floor(ms_ / 86400000.0) * 86400000.0 + h * 3600000.0 + m * 60000.0 + s * 1000.0 + ms;
    return ms_;
  }

  struct Civil { double year, month, day; };

  double timeOfDay() const {
    double t = std::fmod(ms_, 86400000.0);
    return t < 0 ? t + 86400000.0 : t;
  }

  // Days since the epoch to a civil date (Howard Hinnant's algorithm)
  Civil civil() const {
    long long z = (long long)std::floor(ms_ / 86400000.0) + 719468;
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

} // namespace gs
