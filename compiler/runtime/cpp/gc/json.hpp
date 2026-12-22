#pragma once

#include <sstream>
#include <iomanip>
#include <string>
#include <vector>
// String/Array defined by mode-specific runtime

namespace gs {

/**
 * GoodScript JSON class - TypeScript-compatible JSON utilities (GC mode)
 * 
 * Provides JSON.stringify() functionality for basic types.
 * Writes UTF-8.
 */
class JSON {
public:
  /**
   * Converts a JavaScript value to a JSON string
   * Equivalent to TypeScript: JSON.stringify(value)
   */
  
  // Stringify for numbers
  static String stringify(double value) {
    std::ostringstream oss;
    // Check if it's an integer
    if (value == static_cast<int>(value)) {
      oss << static_cast<int>(value);
    } else {
      oss << std::fixed << std::setprecision(6) << value;
      // Remove trailing zeros
      std::string str = oss.str();
      str.erase(str.find_last_not_of('0') + 1, std::string::npos);
      if (str.back() == '.') {
        str.push_back('0');
      }
      return String(str);
    }
    return String(oss.str());
  }
  
  static String stringify(int value) {
    return String(std::to_string(value));
  }
  
  // Stringify for strings (add quotes)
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
  
  static String stringify(const char* value) {
    return stringify(String(value));
  }
  
  // Stringify for booleans
  static String stringify(bool value) {
    return String(value ? "true" : "false");
  }
  
  // Stringify for null (represented as nullptr for pointers)
  static String stringify(std::nullptr_t) {
    return String("null");
  }
  
  // Stringify for arrays
  template<typename T>
  static String stringify(const Array<T>& arr) {
    if (arr.length() == 0) {
      return String("[]");
    }
    
    std::ostringstream oss;
    oss << "[";
    
    for (size_t i = 0; i < arr.length(); i++) {
      if (i > 0) {
        oss << ",";
      }
      
      // Recursive stringify for array elements
      String elem_json = stringify(arr[i]);
      oss << elem_json.toUtf8();
    }
    
    oss << "]";
    return String(oss.str());
  }
  
  /**
   * Parses a JSON string into a JavaScript value
   * Equivalent to TypeScript: JSON.parse(text)
   * 
   * Note: This is a stub - full implementation requires a JSON parser library.
   */
  static String parse(const String& text) {
    // TODO: Implement JSON parsing
    // For now, just return the input text
    return text;
  }
};

} // namespace gs
