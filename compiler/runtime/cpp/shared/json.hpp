#pragma once

#include "counted.hpp"
#include <sstream>
#include <iomanip>
#include <string>
#include <vector>
#include <memory>
#include <optional>
#include <tuple>
#include <type_traits>
#include <unordered_set>
#include <variant>
// String and Array come from the runtime of the memory mode
// String and Array come from the runtime of the memory mode
#include "property.hpp"

namespace gs {

namespace detail {
/** Throws the TypeError of JSON.stringify of a cycle (defined in shared/error.hpp) */
[[noreturn]] void throwCircularJson();
}  // namespace detail

// Forward declaration for LiteralObject
template<typename K, typename V> class Map;
using LiteralObject = Map<gs::String, Property>;

/**
 * GoodScript JSON class - TypeScript-compatible JSON utilities
 * 
 * Provides JSON.parse() and JSON.stringify() functionality.
 * Note: Full JSON support requires a JSON library (e.g., nlohmann/json).
 * This is a minimal implementation for basic types.
 */
class JSON {
  /**
   * The objects being written, around the one now being written: those of each type apart,
   * as an object held by value has the address of what it is the first field of
   */
  template<typename T>
  struct Writing {
    const T* object;
    static std::unordered_set<const T*>& around() {
      // (not thread_local: the collector does not look through those)
      static std::unordered_set<const T*> held;
      return held;
    }
    explicit Writing(const T* written) : object(written) {
      if (!around().insert(written).second) detail::throwCircularJson();
    }
    ~Writing() { around().erase(object); }
    Writing(const Writing&) = delete;
  };

public:
  /**
   * Converts a JavaScript value to a JSON string
   * Equivalent to TypeScript: JSON.stringify(value)
   */
  
  // Stringify for numbers
  static String stringify(double value) {
    // JSON has no NaN or Infinity
    if (!std::isfinite(value)) return String("null");
    return String::from(value);
  }
  
  // Stringify for integers
  static String stringify(int value) {
    return String(std::to_string(value));
  }
  
  // Stringify for booleans
  static String stringify(bool value) {
    return String(value ? "true" : "false");
  }
  
  // Stringify for strings (adds quotes and escapes)
  static String stringify(const String& value) {
    std::u16string out = u"\"";
    auto escape = [&](unsigned unit) {
      char buffer[8];
      snprintf(buffer, sizeof(buffer), "\\u%04x", unit);
      for (const char* p = buffer; *p; p++) out += static_cast<char16_t>(*p);
    };
    for (int i = 0; i < value.length(); ++i) {
      char16_t c = value[i];
      switch (c) {
        case u'"':  out += u"\\\""; break;
        case u'\\': out += u"\\\\"; break;
        case u'\b': out += u"\\b"; break;
        case u'\f': out += u"\\f"; break;
        case u'\n': out += u"\\n"; break;
        case u'\r': out += u"\\r"; break;
        case u'\t': out += u"\\t"; break;
        default:
          if (c < 32) {
            escape(c);
          } else if (c >= 0xD800 && c < 0xE000) {
            // half of a surrogate pair stays; one on its own is escaped, as JSON.stringify does
            bool high = c < 0xDC00;
            if (high && i + 1 < value.length() && value[i + 1] >= 0xDC00 && value[i + 1] < 0xE000) {
              out += c;
              out += value[++i];
            } else {
              escape(c);
            }
          } else {
            out += c;
          }
          break;
      }
    }
    out += u'"';
    return String(std::move(out));
  }
  
  // Stringify for const char*
  static String stringify(const char* value) {
    return stringify(String(value));
  }
  
  // Stringify for null
  static String stringify(std::nullptr_t) {
    return String("null");
  }

  // Stringify for arrays of anything else
  template<typename T>
  static String stringify(const Array<T>& arr) {
    std::ostringstream oss;
    oss << '[';
    for (int i = 0; i < arr.length(); ++i) {
      if (i > 0) oss << ',';
      const T* element = arr[i];
      oss << (element ? stringify(*element).toUtf8() : std::string("null"));
    }
    oss << ']';
    return String(oss.str());
  }

  // Anything else: an object that writes its own fields, a date, a number of another type
  template<typename T>
  static String stringify(const T& value) {
    if constexpr (std::is_arithmetic_v<T>) {
      return stringify(static_cast<double>(value));
    } else if constexpr (requires { value.gs_json(); }) {
      // (an object met again inside itself has no end as text)
      const Writing<T> writing(&value);
      return value.gs_json();
    } else if constexpr (requires { value.toISOString(); }) {
      return stringify(value.toISOString());
    } else if constexpr (requires { std::visit([](const auto&) {}, value); }) {
      return std::visit([](const auto& held) { return JSON::stringify(held); }, value);
    } else {
      return String("{}");
    }
  }

  template<typename T>
  static String stringify(T* value) { return value ? stringify(*value) : String("null"); }

  template<typename T>
  static String stringify(const Counted<T>& value) { return value ? stringify(*value) : String("null"); }

  template<typename T>
  static String stringify(const std::optional<T>& value) { return value ? stringify(*value) : String("null"); }
  static String stringify(const Absent&) { return String("null"); }

  template<typename... T>
  static String stringify(const std::tuple<T...>& value) {
    std::string out = "[";
    bool first = true;
    std::apply([&](const auto&... item) {
      ((out += (first ? "" : ","), first = false, out += stringify(item).toUtf8()), ...);
    }, value);
    return String(out + "]");
  }

  // A record is an object: its keys are written as text
  template<typename K, typename V>
  static String stringify(const Record<K, V>& record) {
    std::string out = "{";
    bool first = true;
    record.list([&](const K& key, const V& value) {
      if (!first) out += ',';
      first = false;
      out += stringify(String::from(key)).toUtf8();
      out += ':';
      out += stringify(value).toUtf8();
    });
    return String(out + "}");
  }

  /** One field of an object: left out when it holds nothing, as undefined is */
  template<typename T>
  static void field(std::string& out, bool& first, const char* key, const T& value, bool optional = true) {
    // an optional field that holds nothing is left out; any other is written as null
    if (optional && isNothing(value)) return;
    if (!first) out += ',';
    first = false;
    out += stringify(String(key)).toUtf8();
    out += ':';
    out += stringify(value).toUtf8();
  }

  /** (a function is left out) */
  template<typename R, typename... Args>
  static void field(std::string&, bool&, const char*, const std::function<R(Args...)>&, bool = true) {}

  // Stringify for std::vector (for interop)
  static String stringify(const std::vector<double>& vec) {
    return stringify(Array<double>(vec));
  }
  
  static String stringify(const std::vector<int>& vec) {
    return stringify(Array<int>(vec));
  }
  
  static String stringify(const std::vector<std::string>& vec) {
    Array<String> arr;
    for (const auto& s : vec) {
      arr.push(String(s));
    }
    return stringify(arr);
  }
  
  // Stringify for Property (type-erased value)
  static String stringify(const Property& prop) {
    switch (prop.type()) {
      case Property::Type::Undefined:
        return String("undefined");
      case Property::Type::Null:
        return String("null");
      case Property::Type::Bool:
        return stringify(prop.asBool());
      case Property::Type::Number:
        return stringify(prop.asNumber());
      case Property::Type::String:
        return stringify(prop.asString());
      case Property::Type::Object:
        // For objects, use a generic representation
        // In a full implementation, would recursively stringify
        return String("{}");
    }
    return String("null");
  }
  
  // Stringify for LiteralObject (object literals)
  static String stringify(const LiteralObject& obj) {
    std::ostringstream oss;
    oss << '{';
    
    bool first = true;
    // Note: This requires Object::keys() which returns the keys
    // We'll iterate manually through the map
    for (auto it = obj.begin(); it != obj.end(); ++it) {
      if (!first) oss << ',';
      first = false;
      
      // Property name (quoted)
      oss << '"' << it->first.toUtf8() << '"';
      oss << ':';
      
      // Property value
      oss << stringify(it->second).toUtf8();
    }
    
    oss << '}';
    return String(oss.str());
  }
  
  /** JSON.stringify(value, null, indent): the same text over lines, indented by spaces or by the text */
  template<typename T>
  static String indented(const T& value, double spaces) {
    return indentedBy(stringify(value), std::u16string(static_cast<size_t>(std::max(0.0, std::min(10.0, spaces))), u' '));
  }
  template<typename T>
  static String indented(const T& value, const String& gap) {
    return indentedBy(stringify(value), std::u16string(gap.view().substr(0, 10)));
  }

  static String indentedBy(const String& compact, const std::u16string& gap) {
    if (gap.empty()) return compact;
    std::u16string out;
    size_t depth = 0;
    bool quoted = false;
    auto line = [&] {
      out += u'\n';
      for (size_t i = 0; i < depth; ++i) out += gap;
    };
    auto text = compact.view();
    for (size_t i = 0; i < text.size(); ++i) {
      char16_t c = text[i];
      if (quoted) {
        out += c;
        if (c == u'\\') out += text[++i];
        else if (c == u'"') quoted = false;
      } else if (c == u'{' || c == u'[') {
        out += c;
        if (i + 1 < text.size() && (text[i + 1] == u'}' || text[i + 1] == u']')) out += text[++i];
        else { ++depth; line(); }
      } else if (c == u'}' || c == u']') {
        --depth;
        line();
        out += c;
      } else if (c == u',') {
        out += c;
        line();
      } else if (c == u':') {
        out += u": ";
      } else {
        out += c;
        quoted = c == u'"';
      }
    }
    return String(std::move(out));
  }

  /**
   * Parses a JSON string
   * Equivalent to TypeScript: JSON.parse(text)
   * 
   * Note: This is a very basic implementation. For production use,
   * integrate a proper JSON library like nlohmann/json or simdjson.
   */
  static String parse(const String& text) {
    // TODO: Implement full JSON parsing
    // For now, just return the input (placeholder)
    // In production, use nlohmann::json or similar
    return text;
  }
};

} // namespace gs
