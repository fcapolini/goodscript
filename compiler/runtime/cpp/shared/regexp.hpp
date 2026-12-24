#pragma once

#include <algorithm>

/**
 * Regular expressions for both memory modes, on the PCRE2 library in vendor/pcre2.
 *
 * `gs::RegExp` is a handle: a copy refers to the same regular expression, with
 * the same `lastIndex`, the way a reference does in JavaScript. A pattern is
 * compiled once and kept for the life of the program, so a regular expression
 * written in a loop costs a lookup, not a compilation.
 *
 * Positions are UTF-16 code units, as in JavaScript. The 16-bit PCRE2 reads the
 * text as UTF-16, so a surrogate pair is one character to `.` and `\u{...}`.
 * A group that did not take part in a match reads as the empty string.
 *
 * Included by each runtime after its String and Array are complete; the
 * program links vendor/pcre2/src/pcre2_all.c.
 */

#define PCRE2_CODE_UNIT_WIDTH 16
#ifndef PCRE2_STATIC
#define PCRE2_STATIC 1
#endif
#include "../../../vendor/pcre2/src/pcre2.h"

#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <vector>

namespace gs {

class RegExp {
public:
  /** Where a match and its groups lie in the subject; an unset group is npos */
  struct Match {
    std::vector<std::pair<size_t, size_t>> spans;
    size_t start() const { return spans[0].first; }
    size_t end() const { return spans[0].second; }
    size_t groups() const { return spans.size() - 1; }
  };

private:
  struct Code {
    pcre2_code* code = nullptr;
    uint32_t groups = 0;
  };

  static const Code* compile(const std::u16string& source, const std::string& flags) {
    static std::mutex lock;
    static std::unordered_map<std::u16string, Code*> cache;
    std::lock_guard<std::mutex> guard(lock);
    std::u16string key = std::u16string(flags.begin(), flags.end()) + u"/" + source;
    auto found = cache.find(key);
    if (found != cache.end()) return found->second;

    // JavaScript: UTF, \u escapes, `$` only at the very end, any line terminator
    uint32_t options = PCRE2_UTF | PCRE2_ALT_BSUX | PCRE2_MATCH_UNSET_BACKREF | PCRE2_DOLLAR_ENDONLY;
    for (char c : flags) {
      switch (c) {
        case 'i': options |= PCRE2_CASELESS; break;
        case 'm': options |= PCRE2_MULTILINE; break;
        case 's': options |= PCRE2_DOTALL; break;
        case 'g': case 'u': case 'y': case 'd': case 'v': break;
        default: throw Error(String("Invalid regular expression flags: " + flags));
      }
    }
    pcre2_compile_context* context = pcre2_compile_context_create(nullptr);
    pcre2_set_newline(context, PCRE2_NEWLINE_ANY);
    pcre2_set_compile_extra_options(context, PCRE2_EXTRA_ALT_BSUX);
    int errorNumber = 0;
    PCRE2_SIZE errorOffset = 0;
    pcre2_code* code = pcre2_compile(reinterpret_cast<PCRE2_SPTR>(source.c_str()), source.size(),
                                     options, &errorNumber, &errorOffset, context);
    pcre2_compile_context_free(context);
    if (!code) {
      PCRE2_UCHAR message[256];
      pcre2_get_error_message(errorNumber, message, sizeof(message) / sizeof(message[0]));
      throw Error(String(u"Invalid regular expression: /") + String(source) + String(u"/: ") +
                  String(reinterpret_cast<const char16_t*>(message)));
    }
    Code* entry = new Code();
    entry->code = code;
    pcre2_pattern_info(code, PCRE2_INFO_CAPTURECOUNT, &entry->groups);
    cache[key] = entry;
    return entry;
  }

  std::u16string source_;
  std::string flags_;
  const Code* code_;
  std::shared_ptr<double> lastIndex_;

  bool has(char flag) const { return flags_.find(flag) != std::string::npos; }

public:
  /** What an array of regular expressions or a field not yet set holds: one that matches the empty string */
  RegExp() : RegExp(String(""), String("")) {}

  RegExp(const String& source, const String& flags = String(""))
    : source_(source.view()), flags_(flags.toUtf8()),
      code_(compile(source_, flags_)), lastIndex_(std::make_shared<double>(0)) {}

  /** Find a match at or after `from` (at `from` exactly if `anchored`) */
  bool match(const char16_t* subject, size_t length, size_t from, bool anchored, Match& found) const {
    if (from > length) return false;
    pcre2_match_data* data = pcre2_match_data_create_from_pattern(code_->code, nullptr);
    int result = pcre2_match(code_->code, reinterpret_cast<PCRE2_SPTR>(subject), length, from,
                             anchored ? PCRE2_ANCHORED : 0, data, nullptr);
    if (result < 0) {
      pcre2_match_data_free(data);
      return false;
    }
    const PCRE2_SIZE* vector = pcre2_get_ovector_pointer(data);
    found.spans.assign(code_->groups + 1, { std::string::npos, std::string::npos });
    for (uint32_t i = 0; i <= code_->groups; i++) {
      if (vector[2 * i] != PCRE2_UNSET) found.spans[i] = { vector[2 * i], vector[2 * i + 1] };
    }
    pcre2_match_data_free(data);
    return true;
  }

  /** The number of the group with that name, or -1 */
  int groupNamed(const std::u16string& name) const {
    int number = pcre2_substring_number_from_name(code_->code, reinterpret_cast<PCRE2_SPTR>(name.c_str()));
    return number < 0 ? -1 : number;
  }

  /** The named groups: each name with the number of its group */
  std::vector<std::pair<std::u16string, int>> groupList() const {
    std::vector<std::pair<std::u16string, int>> list;
    uint32_t count = 0, size = 0;
    PCRE2_SPTR table = nullptr;
    pcre2_pattern_info(code_->code, PCRE2_INFO_NAMECOUNT, &count);
    pcre2_pattern_info(code_->code, PCRE2_INFO_NAMEENTRYSIZE, &size);
    pcre2_pattern_info(code_->code, PCRE2_INFO_NAMETABLE, &table);
    for (uint32_t i = 0; i < count; i++) {
      const char16_t* entry = reinterpret_cast<const char16_t*>(table) + i * size;
      list.emplace_back(std::u16string(entry + 1), static_cast<int>(entry[0]));
    }
    // (PCRE lists them by name, JavaScript as the pattern has them)
    std::sort(list.begin(), list.end(), [](const auto& a, const auto& b) { return a.second < b.second; });
    return list;
  }

  bool global() const { return has('g'); }
  bool sticky() const { return has('y'); }

  // The properties, read as the getters and setters of an accessor
  String get_source() const { return String(source_); }
  String get_flags() const { return String(flags_); }
  bool get_global() const { return has('g'); }
  bool get_ignoreCase() const { return has('i'); }
  bool get_multiline() const { return has('m'); }
  bool get_dotAll() const { return has('s'); }
  bool get_unicode() const { return has('u'); }
  bool get_sticky() const { return has('y'); }
  double get_lastIndex() const { return *lastIndex_; }
  void set_lastIndex(double index) const { *lastIndex_ = index; }

  /** A match from `lastIndex` on for a global or sticky expression, with lastIndex moved past it */
  bool next(const String& subject, Match& found) const {
    bool moves = global() || sticky();
    size_t from = 0;
    if (moves) {
      double index = *lastIndex_;
      if (index < 0 || index > subject.length()) {
        *lastIndex_ = 0;
        return false;
      }
      from = static_cast<size_t>(index);
    }
    if (!match(subject.data16(), subject.length(), from, sticky(), found)) {
      if (moves) *lastIndex_ = 0;
      return false;
    }
    if (moves) *lastIndex_ = static_cast<double>(found.end());
    return true;
  }

  bool test(const String& subject) const {
    Match found;
    return next(subject, found);
  }

  /** The whole match and then its groups, or nothing */
  std::optional<Array<String>> exec(const String& subject) const {
    Match found;
    if (!next(subject, found)) return std::nullopt;
    return strings(subject, found);
  }

  Array<String> strings(const String& subject, const Match& found) const {
    Array<String> result;
    std::u16string_view text = subject.view();
    for (const auto& span : found.spans) {
      result.push(span.first == std::string::npos ? String("") : String(text.substr(span.first, span.second - span.first)));
    }
    RegExp self = *this;
    result.setMatch(static_cast<int>(found.start()), subject, [self](const std::u16string& name) { return self.groupNamed(name); });
    result.matchList_ = [self]() { return self.groupList(); };
    return result;
  }

  /** The offset after the character at `at` (two units for a surrogate pair), so an empty match does not stay where it is */
  static size_t after(const String& subject, size_t at) {
    size_t length = static_cast<size_t>(subject.length());
    if (at + 1 < length && subject[static_cast<int>(at)] >= 0xD800 && subject[static_cast<int>(at)] < 0xDC00 &&
        subject[static_cast<int>(at) + 1] >= 0xDC00 && subject[static_cast<int>(at) + 1] < 0xE000) {
      return at + 2;
    }
    return at + 1;
  }
};

namespace regexp_detail {

/** An argument of a replacer function: a string or the offset, whichever the parameter asks for */
struct Argument {
  std::u16string text;
  double number;
  operator String() const { return String(text); }
  operator double() const { return number; }
};

template <typename F, size_t... I>
constexpr bool takes(std::index_sequence<I...>) {
  return std::is_invocable_v<F&, decltype((void)I, std::declval<Argument>())...>;
}

template <size_t N, typename F>
String call(F& replacer, const std::vector<Argument>& arguments) {
  if constexpr (N == 0) {
    if constexpr (std::is_invocable_v<F&>) return String(replacer());
    else return String("");
  } else if constexpr (takes<F>(std::make_index_sequence<N>{})) {
    if (arguments.size() >= N) {
      return [&]<size_t... I>(std::index_sequence<I...>) {
        return String(replacer(arguments[I]...));
      }(std::make_index_sequence<N>{});
    }
    return call<N - 1>(replacer, arguments);
  } else {
    return call<N - 1>(replacer, arguments);
  }
}

/** $1, $&, $<name> and the like in a replacement string */
inline std::u16string expand(const std::u16string& pattern, const std::u16string& subject,
                          const RegExp& regexp, const RegExp::Match& found) {
  std::u16string result;
  auto group = [&](size_t number) {
    if (number >= found.spans.size() || found.spans[number].first == std::string::npos) return;
    result += subject.substr(found.spans[number].first, found.spans[number].second - found.spans[number].first);
  };
  for (size_t i = 0; i < pattern.size(); i++) {
    char16_t c = pattern[i];
    if (c != u'$' || i + 1 >= pattern.size()) { result += c; continue; }
    char16_t n = pattern[i + 1];
    if (n == u'$') { result += u'$'; i++; }
    else if (n == u'&') { group(0); i++; }
    else if (n == u'`') { result += subject.substr(0, found.start()); i++; }
    else if (n == u'\'') { result += subject.substr(found.end()); i++; }
    else if (n >= u'0' && n <= u'9') {
      size_t number = n - u'0';
      size_t used = 1;
      if (i + 2 < pattern.size() && pattern[i + 2] >= u'0' && pattern[i + 2] <= u'9') {
        size_t two = number * 10 + (pattern[i + 2] - u'0');
        if (two >= 1 && two <= found.groups()) { number = two; used = 2; }
      }
      if (number >= 1 && number <= found.groups()) { group(number); i += used; }
      else result += c;
    } else if (n == u'<') {
      size_t close = pattern.find(u'>', i + 2);
      int number = close == std::string::npos ? -1 : regexp.groupNamed(pattern.substr(i + 2, close - i - 2));
      if (number >= 0) { group(number); i = close; }
      else result += c;
    } else result += c;
  }
  return result;
}

/** Replace the first match, or every one for a global expression, with what `make` gives for each */
template <typename Make>
String replace(const String& subject, const RegExp& regexp, bool all, Make make) {
  std::u16string text(subject.view());
  std::u16string result;
  size_t copied = 0;
  size_t from = 0;
  RegExp::Match found;
  while (regexp.match(subject.data16(), subject.length(), from, false, found)) {
    result += text.substr(copied, found.start() - copied);
    result += make(text, found);
    copied = found.end();
    if (!all) break;
    from = found.end() == found.start() ? RegExp::after(subject, found.end()) : found.end();
    if (from > text.size()) break;
  }
  if (all) regexp.set_lastIndex(0);
  result += text.substr(copied);
  return String(std::move(result));
}

template <typename F>
String replaceWith(const String& subject, const RegExp& regexp, F& replacer, bool all) {
  return replace(subject, regexp, all, [&](const std::u16string& text, const RegExp::Match& found) {
    std::vector<Argument> arguments;
    for (const auto& span : found.spans) {
      arguments.push_back({ span.first == std::string::npos ? std::u16string() : text.substr(span.first, span.second - span.first), 0 });
    }
    arguments.push_back({ std::u16string(), static_cast<double>(found.start()) });
    arguments.push_back({ text, 0 });
    return std::u16string(regexp_detail::call<12>(replacer, arguments).view());
  });
}

}  // namespace regexp_detail

inline String String::replace(const RegExp& regexp, const String& replacement) const {
  std::u16string pattern(replacement.view());
  return regexp_detail::replace(*this, regexp, regexp.global(),
    [&](const std::u16string& text, const RegExp::Match& found) { return regexp_detail::expand(pattern, text, regexp, found); });
}

inline String String::replaceAll(const RegExp& regexp, const String& replacement) const {
  if (!regexp.global()) throw Error("replaceAll must be called with a global RegExp");
  std::u16string pattern(replacement.view());
  return regexp_detail::replace(*this, regexp, true,
    [&](const std::u16string& text, const RegExp::Match& found) { return regexp_detail::expand(pattern, text, regexp, found); });
}

template <typename F, typename>
inline String String::replace(const RegExp& regexp, F&& replacer) const {
  return regexp_detail::replaceWith(*this, regexp, replacer, regexp.global());
}

template <typename F, typename>
inline String String::replaceAll(const RegExp& regexp, F&& replacer) const {
  if (!regexp.global()) throw Error("replaceAll must be called with a global RegExp");
  return regexp_detail::replaceWith(*this, regexp, replacer, true);
}

inline std::optional<Array<String>> String::match(const RegExp& regexp) const {
  if (!regexp.global()) return regexp.exec(*this);
  Array<String> all;
  RegExp::Match found;
  size_t from = 0;
  while (regexp.match(data16(), length(), from, false, found)) {
    all.push(regexp.strings(*this, found).get_or_default(0));
    from = found.end() == found.start() ? RegExp::after(*this, found.end()) : found.end();
  }
  regexp.set_lastIndex(0);
  if (all.length() == 0) return std::nullopt;
  return all;
}

inline Array<Array<String>> String::matchAll(const RegExp& regexp) const {
  if (!regexp.global()) throw Error("matchAll must be called with a global RegExp");
  Array<Array<String>> all;
  RegExp::Match found;
  size_t from = static_cast<size_t>(regexp.get_lastIndex());
  while (regexp.match(data16(), length(), from, false, found)) {
    all.push(regexp.strings(*this, found));
    from = found.end() == found.start() ? RegExp::after(*this, found.end()) : found.end();
  }
  return all;
}

inline int String::search(const RegExp& regexp) const {
  RegExp::Match found;
  return regexp.match(data16(), length(), 0, false, found) ? static_cast<int>(found.start()) : -1;
}

inline Array<String> String::split(const String& separator) const {
  Array<String> parts;
  if (separator.view().empty()) {
    // one string per code unit, as JavaScript does
    for (int i = 0; i < length(); i++) parts.push(charAt(i));
    return parts;
  }
  size_t copied = 0;
  size_t at;
  while ((at = view().find(separator.view(), copied)) != std::u16string_view::npos) {
    parts.push(String(view().substr(copied, at - copied)));
    copied = at + separator.view().size();
  }
  parts.push(String(view().substr(copied)));
  return parts;
}

template <typename S>
auto String::split(const S& separator, double limit) const {
  Array<String> parts = split(separator);
  return limit >= 0 && limit < parts.length() ? parts.slice(0, static_cast<int>(limit)) : parts;
}

inline Array<String> String::split(const RegExp& regexp) const {
  Array<String> parts;
  std::u16string text(view());
  RegExp::Match found;
  if (text.empty()) {
    if (!regexp.match(data16(), length(), 0, true, found)) parts.push(String(""));
    return parts;
  }
  size_t copied = 0;
  size_t from = 0;
  while (from < text.size() && regexp.match(data16(), length(), from, false, found)) {
    if (found.start() >= text.size()) break;
    if (found.end() == copied) {
      from = RegExp::after(*this, found.start());
      continue;
    }
    parts.push(String(text.substr(copied, found.start() - copied)));
    for (size_t i = 1; i < found.spans.size(); i++) {
      const auto& span = found.spans[i];
      parts.push(span.first == std::string::npos ? String("") : String(text.substr(span.first, span.second - span.first)));
    }
    copied = found.end();
    from = copied;
  }
  parts.push(String(text.substr(copied)));
  return parts;
}

}  // namespace gs
