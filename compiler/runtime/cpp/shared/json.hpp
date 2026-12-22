#pragma once

#include <sstream>
#include <iomanip>
#include <string>
#include <vector>
#include <memory>
// String and Array come from the runtime of the memory mode
// String and Array come from the runtime of the memory mode
#include "property.hpp"

namespace gs {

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
  
  // Stringify for number arrays
  static String stringify(const Array<double>& arr) {
    std::ostringstream oss;
    oss << '[';
    
    for (int i = 0; i < arr.length(); ++i) {
      if (i > 0) oss << ',';
      auto ptr = arr[i];
      if (ptr) {
        oss << stringify(*ptr).toUtf8();
      } else {
        oss << "null";
      }
    }
    
    oss << ']';
    return String(oss.str());
  }
  
  // Stringify for integer arrays
  static String stringify(const Array<int>& arr) {
    std::ostringstream oss;
    oss << '[';
    
    for (int i = 0; i < arr.length(); ++i) {
      if (i > 0) oss << ',';
      auto ptr = arr[i];
      if (ptr) {
        oss << *ptr;
      } else {
        oss << "null";
      }
    }
    
    oss << ']';
    return String(oss.str());
  }
  
  // Stringify for string arrays
  static String stringify(const Array<String>& arr) {
    std::ostringstream oss;
    oss << '[';
    
    for (int i = 0; i < arr.length(); ++i) {
      if (i > 0) oss << ',';
      auto ptr = arr[i];
      if (ptr) {
        oss << stringify(*ptr).toUtf8();
      } else {
        oss << "null";
      }
    }
    
    oss << ']';
    return String(oss.str());
  }
  
  // Stringify for boolean arrays
  static String stringify(const Array<bool>& arr) {
    std::ostringstream oss;
    oss << '[';
    
    for (int i = 0; i < arr.length(); ++i) {
      if (i > 0) oss << ',';
      bool value = arr[i];
      oss << (value ? "true" : "false");
    }
    
    oss << ']';
    return String(oss.str());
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
