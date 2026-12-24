#pragma once

/**
 * GoodScript HTTP Runtime Library (cpp-httplib backend), shared by both memory modes
 * 
 * Cross-platform HTTP/HTTPS client using cpp-httplib.
 * Provides both synchronous and asynchronous HTTP operations.
 * 
 * Platform support:
 *   - macOS: HTTP always, HTTPS via system OpenSSL/LibreSSL (preferred) or BearSSL fallback
 *   - Windows: HTTP always, HTTPS via vendored BearSSL (fallback)
 *   - Linux: HTTP always, HTTPS via system OpenSSL (preferred) or BearSSL fallback
 * 
 * Note: HTTPS uses system OpenSSL when available, falls back to vendored BearSSL
 * Requires: cpp-httplib (header-only, MIT license)
 * 
 * Note: This header should be included AFTER gs_string.hpp, gs_map.hpp, and gs_error.hpp
 */

// Conditional HTTPS support based on OpenSSL/BearSSL availability
#ifdef GS_ENABLE_HTTPS
  #ifdef GS_USE_BEARSSL
    // Use BearSSL with OpenSSL compatibility shim
    #include "../bearssl_shim.hpp"
  #endif
  #define CPPHTTPLIB_OPENSSL_SUPPORT
#endif

#include "../../../vendor/cpp-httplib/httplib.h"

#include <string>
#include <optional>
#include <memory>
#include <future>
#include <thread>
#include <cctype>
#include <chrono>
#include <map>
#include <vector>


namespace gs {
namespace http {

/**
 * HTTP Response structure
 */
struct HttpResponse {
  int status;
  gs::String statusText;
  gs::Map<gs::String, gs::String> headers;
  gs::String body;
  
  HttpResponse() : status(0) {}
};

/**
 * Internal helper to convert httplib response to HttpResponse
 */
static HttpResponse convertResponse(const httplib::Response& res) {
  HttpResponse response;
  response.status = res.status;
  response.statusText = gs::String(res.reason);
  response.body = gs::String(res.body);
  
  // Convert headers
  for (const auto& header : res.headers) {
    response.headers.set(gs::String(header.first), gs::String(header.second));
  }
  
  return response;
}

// --- request(): what @goodscript/http is written over -----------------------------------
//
// It does what `fetch` does with the same arguments: any method and headers, a timeout for
// the whole exchange, redirects, and the response's headers lower-cased and in order.
// A request that gets no response is not thrown: its status is 0, its statusText says what
// went wrong ('url', 'body', 'header', 'timeout' or 'network').

namespace exchange {

struct Sent {
  std::string method, url, body;
  std::map<std::string, std::string> headers;  // names in lower case
  long timeout = 0;                            // milliseconds, 0 for none asked for
};

struct Received {
  int status = 0;
  std::string reason, body;
  std::map<std::string, std::string> headers;
};

inline Received failed(const char* why) {
  Received received;
  received.reason = why;
  return received;
}

inline std::string lower(std::string text) {
  for (auto& c : text) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
  return text;
}

/** A method or header name: nothing that could end the line it is written on */
inline bool isToken(const std::string& text) {
  static const std::string marks = "!#$%&'*+-.^_`|~";
  if (text.empty()) return false;
  for (unsigned char c : text) {
    if (!std::isalnum(c) && marks.find(c) == std::string::npos) return false;
  }
  return true;
}

struct Url {
  std::string scheme, authority, path, query;
  std::string origin() const { return scheme + "://" + authority; }
};

inline std::string encoded(const std::string& text) {
  static const char* digits = "0123456789ABCDEF";
  std::string out;
  for (unsigned char c : text) {
    if (c <= 0x20 || c >= 0x7f || c == '"' || c == '<' || c == '>' || c == '`' || c == '{' || c == '}') {
      out += '%';
      out += digits[c >> 4];
      out += digits[c & 15];
    } else {
      out += static_cast<char>(c);
    }
  }
  return out;
}

/** The path with its `.` and `..` worked out */
inline std::string dotted(const std::string& path) {
  std::vector<std::string> parts;
  bool directory = false;
  for (size_t at = 1; at <= path.size();) {
    size_t next = path.find('/', at);
    if (next == std::string::npos) next = path.size();
    std::string part = path.substr(at, next - at);
    directory = part == "." || part == "..";
    if (part == "..") {
      if (!parts.empty()) parts.pop_back();
    } else if (part != ".") {
      parts.push_back(part);
    }
    at = next + 1;
  }
  std::string out;
  for (const auto& part : parts) out += "/" + part;
  if (directory || out.empty()) out += "/";
  return out;
}

inline std::optional<Url> parse(std::string text) {
  while (!text.empty() && static_cast<unsigned char>(text.front()) <= 0x20) text.erase(text.begin());
  while (!text.empty() && static_cast<unsigned char>(text.back()) <= 0x20) text.pop_back();
  text = text.substr(0, text.find('#'));
  size_t colon = text.find("://");
  if (colon == std::string::npos) return std::nullopt;
  Url url;
  url.scheme = lower(text.substr(0, colon));
  if (url.scheme != "http" && url.scheme != "https") return std::nullopt;
  size_t start = colon + 3;
  size_t end = text.find_first_of("/?", start);
  if (end == std::string::npos) end = text.size();
  url.authority = lower(text.substr(start, end - start));
  if (url.authority.empty() || url.authority.find_first_of("@ \t\r\n\\") != std::string::npos) return std::nullopt;
  size_t port = url.authority.rfind(':');
  if (port != std::string::npos && url.authority.find(']', port) == std::string::npos) {
    std::string digits = url.authority.substr(port + 1);
    if (digits.size() > 5 || digits.find_first_not_of("0123456789") != std::string::npos) return std::nullopt;
    if (!digits.empty() && std::stol(digits) > 65535) return std::nullopt;
    if (port == 0) return std::nullopt;
    if (digits.empty()) url.authority.pop_back();
  }
  std::string rest = text.substr(end);
  size_t question = rest.find('?');
  std::string path = rest.substr(0, question);
  url.query = question == std::string::npos ? "" : encoded(rest.substr(question));
  url.path = dotted(encoded(path.empty() ? "/" : path));
  return url;
}

/** Where a `Location` header points, seen from the URL that sent it */
inline std::string against(const Url& from, const std::string& location) {
  if (location.find("://") != std::string::npos) return location;
  if (location.rfind("//", 0) == 0) return from.scheme + ":" + location;
  if (location.rfind("/", 0) == 0) return from.origin() + location;
  if (location.rfind("?", 0) == 0) return from.origin() + from.path + location;
  return from.origin() + from.path.substr(0, from.path.rfind('/') + 1) + location;
}

inline Received perform(Sent sent) {
  std::string upper = sent.method;
  for (auto& c : upper) if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
  if (upper == "GET" || upper == "HEAD" || upper == "POST" || upper == "PUT" || upper == "DELETE" || upper == "OPTIONS") {
    sent.method = upper;
  }
  if (!isToken(sent.method)) return failed("header");
  for (auto& [name, value] : sent.headers) {
    if (!isToken(name) || value.find_first_of(std::string("\r\n\0", 3)) != std::string::npos) return failed("header");
  }
  if (!sent.body.empty() && (sent.method == "GET" || sent.method == "HEAD")) return failed("body");
  auto url = parse(sent.url);
  if (!url) return failed("url");
  if (!sent.body.empty()) sent.headers.emplace("content-type", "text/plain;charset=UTF-8");
  sent.headers.emplace("accept", "*/*");
  sent.headers.emplace("user-agent", "goodscript");

  long limit = sent.timeout > 0 ? sent.timeout : 300000;
  auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(limit);
  for (int redirects = 0; redirects <= 20; redirects++) {
    #ifndef GS_ENABLE_HTTPS
    if (url->scheme == "https") return failed("network");
    #endif
    auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now());
    if (left.count() <= 0) return failed("timeout");
    httplib::Client client(url->origin());
    if (!client.is_valid()) return failed("network");
    client.set_path_encode(false);
    client.set_follow_location(false);
    client.set_connection_timeout(left);
    client.set_read_timeout(left);
    client.set_write_timeout(left);
    client.set_max_timeout(left);

    httplib::Request request;
    request.method = sent.method;
    request.path = url->path + url->query;
    for (const auto& [name, value] : sent.headers) request.set_header(name, value);
    request.body = sent.body;

    auto result = client.send(request);
    if (!result) {
      return failed(std::chrono::steady_clock::now() >= deadline ? "timeout" : "network");
    }
    int status = result->status;
    bool moved = status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    if (moved && result->has_header("Location")) {
      if (((status == 301 || status == 302) && sent.method == "POST") ||
          (status == 303 && sent.method != "GET" && sent.method != "HEAD")) {
        sent.method = "GET";
        sent.body.clear();
        sent.headers.erase("content-type");
      }
      auto next = parse(against(*url, result->get_header_value("Location")));
      if (!next) return failed("network");
      // (credentials are not handed on to somewhere else)
      if (next->origin() != url->origin()) sent.headers.erase("authorization");
      url = next;
      continue;
    }
    Received received;
    received.status = status;
    received.reason = result->reason;
    received.body = result->body;
    if (received.body.rfind("\xEF\xBB\xBF", 0) == 0) received.body.erase(0, 3);
    for (const auto& [name, value] : result->headers) {
      std::string key = lower(name);
      auto [at, added] = received.headers.emplace(key, value);
      if (!added) at->second = key == "set-cookie" ? value : at->second + ", " + value;
    }
    return received;
  }
  return failed("network");
}

/** The arguments as plain C++, which another thread may hold: the program's strings are its own */
inline Sent sent(const gs::String& method, const gs::String& url,
                 const gs::Map<gs::String, gs::String>& headers, const gs::String& body, double timeout) {
  Sent out;
  out.method = method.toUtf8();
  out.url = url.toUtf8();
  out.body = body.toUtf8();
  out.timeout = timeout > 0 ? static_cast<long>(std::min(timeout, 2147483647.0)) : 0;
  for (const auto& [name, value] : headers) {
    std::string text = value.toUtf8();
    size_t first = text.find_first_not_of(" \t\r\n");
    text = first == std::string::npos ? "" : text.substr(first, text.find_last_not_of(" \t\r\n") - first + 1);
    out.headers[lower(name.toUtf8())] = text;
  }
  return out;
}

inline HttpResponse response(const Received& received) {
  HttpResponse out;
  out.status = received.status;
  out.statusText = gs::String(received.reason);
  out.body = gs::String(received.body);
  for (const auto& [name, value] : received.headers) out.headers.set(gs::String(name), gs::String(value));
  return out;
}

}  // namespace exchange

/**
 * HTTP - Synchronous HTTP client
 * 
 * Static class providing synchronous (blocking) HTTP operations.
 */
class HTTP {
public:
  static HttpResponse request(const gs::String& method, const gs::String& url,
                              const gs::Map<gs::String, gs::String>& headers, const gs::String& body, double timeout) {
    return exchange::response(exchange::perform(exchange::sent(method, url, headers, body, timeout)));
  }

  /**
   * Perform synchronous HTTP GET request
   * 
   * @param url - The URL to fetch
   * @returns HttpResponse with status, headers, and body
   * @throws gs::Error on network errors or timeouts
   */
  static HttpResponse syncFetch(const gs::String& url) {
    std::string url_str = url.toUtf8();
    
    // Check for HTTPS without SSL support
    #ifndef GS_ENABLE_HTTPS
    if (url_str.find("https://") == 0) {
      throw gs::Error("HTTPS not supported - rebuild with OpenSSL to enable HTTPS\n"
                      "  macOS:  brew install openssl\n"
                      "  Linux:  sudo apt install libssl-dev");
    }
    #endif
    
    // Parse URL into scheme://host:port/path
    // For simplicity, assume http://hostname/path format
    std::string scheme, host, path;
    int port = 80;
    
    // Simple URL parsing
    size_t scheme_end = url_str.find("://");
    if (scheme_end != std::string::npos) {
      scheme = url_str.substr(0, scheme_end);
      url_str = url_str.substr(scheme_end + 3);
      
      // Set default port based on scheme
      if (scheme == "https") {
        port = 443;
      }
    }
    
    size_t path_start = url_str.find('/');
    if (path_start != std::string::npos) {
      host = url_str.substr(0, path_start);
      path = url_str.substr(path_start);
    } else {
      host = url_str;
      path = "/";
    }
    
    // Check for port in host
    size_t port_pos = host.find(':');
    if (port_pos != std::string::npos) {
      port = std::stoi(host.substr(port_pos + 1));
      host = host.substr(0, port_pos);
    }
    
    // Create client with host and port
    httplib::Client client(host, port);
    
    // Set reasonable timeouts (in seconds)
    client.set_connection_timeout(10, 0);  // 10 seconds connection timeout
    client.set_read_timeout(30, 0);         // 30 seconds read timeout
    client.set_write_timeout(30, 0);        // 30 seconds write timeout
    
    // Enable redirect following
    client.set_follow_location(true);
    
    // Perform GET request
    auto res = client.Get(path);
    
    if (!res) {
      throw gs::Error("HTTP request failed: " + std::string(httplib::to_string(res.error())));
    }
    
    return convertResponse(res.value());
  }
  
  /**
   * Perform synchronous HTTP POST request
   * 
   * @param url - The URL to post to
   * @param body - Request body
   * @param contentType - Content-Type header
   * @returns HttpResponse with status, headers, and body
   * @throws gs::Error on network errors or timeouts
   */
  static HttpResponse post(const gs::String& url, const gs::String& body, const gs::String& contentType) {
    std::string url_str = url.toUtf8();
    std::string host, path;
    int port = 80;
    
    // Simple URL parsing (same as above)
    size_t scheme_end = url_str.find("://");
    if (scheme_end != std::string::npos) {
      url_str = url_str.substr(scheme_end + 3);
    }
    
    size_t path_start = url_str.find('/');
    if (path_start != std::string::npos) {
      host = url_str.substr(0, path_start);
      path = url_str.substr(path_start);
    } else {
      host = url_str;
      path = "/";
    }
    
    size_t port_pos = host.find(':');
    if (port_pos != std::string::npos) {
      port = std::stoi(host.substr(port_pos + 1));
      host = host.substr(0, port_pos);
    }
    
    // Create client with timeouts
    httplib::Client client(host, port);
    client.set_connection_timeout(10, 0);
    client.set_read_timeout(30, 0);
    client.set_write_timeout(30, 0);
    client.set_follow_location(true);
    
    // Perform POST request
    auto res = client.Post(path, body.toUtf8(), contentType.toUtf8());
    
    if (!res) {
      throw gs::Error("HTTP POST failed: " + std::string(httplib::to_string(res.error())));
    }
    
    return convertResponse(res.value());
  }
};


/**
 * HTTPAsync - Asynchronous HTTP client
 * 
 * Static class providing asynchronous (non-blocking) HTTP operations.
 * Methods return gs::Promise<T> for use with co_await.
 * 
 * Implementation: each request runs on a thread of its own, and the event loop
 * settles its promise when the thread is done.
 */
class HTTPAsync {
public:
  static gs::Promise<HttpResponse> request(const gs::String& method, const gs::String& url,
                                           const gs::Map<gs::String, gs::String>& headers, const gs::String& body,
                                           double timeout) {
    auto sent = exchange::sent(method, url, headers, body, timeout);
    // (the response is made into the program's strings here, on the program's own thread)
    auto received = co_await gs::inBackground<exchange::Received>([sent] { return exchange::perform(sent); });
    co_return exchange::response(received);
  }

  /**
   * Perform asynchronous HTTP GET request
   * 
   * Executes the HTTP request on a background thread pool, allowing the calling
   * coroutine to suspend and resume when the request completes.
   * 
   * @param url - The URL to fetch
   * @returns gs::Promise<HttpResponse>
   * 
   * Example:
   *   const response = await HTTPAsync.fetch('http://example.com/api/data');
   */
  static gs::Promise<HttpResponse> fetch(const gs::String& url) {
    return gs::inBackground<HttpResponse>([url] { return HTTP::syncFetch(url); });
  }
  
  /**
   * Perform asynchronous HTTP POST request
   * 
   * Executes the HTTP request on a background thread pool, allowing the calling
   * coroutine to suspend and resume when the request completes.
   * 
   * @param url - The URL to post to
   * @param body - Request body
   * @param contentType - Content-Type header
   * @returns gs::Promise<HttpResponse>
   * 
   * Example:
   *   const response = await HTTPAsync.post('http://api.com/data', '{"key":"value"}', 'application/json');
   */
  static gs::Promise<HttpResponse> post(const gs::String& url, const gs::String& body, const gs::String& contentType) {
    return gs::inBackground<HttpResponse>([url, body, contentType] { return HTTP::post(url, body, contentType); });
  }
};

} // namespace http
} // namespace gs
