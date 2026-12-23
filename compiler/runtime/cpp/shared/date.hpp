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
