using System.Net;
using System.Net.Sockets;

namespace TeaPremium.Api.Middleware;

/// <summary>
/// The key every per-address limit counts under. One IPv6 subscriber is given a whole /64 network,
/// so the network stands for the client the way a single address does with IPv4.
/// </summary>
internal static class ClientAddressKey
{
    private const int Ipv6NetworkBytes = 8;

    public static string From(HttpContext context) => From(context.Connection.RemoteIpAddress);

    public static string From(IPAddress? address)
    {
        if (address is null) return "unknown";
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (address.AddressFamily != AddressFamily.InterNetworkV6) return address.ToString();

        var bytes = address.GetAddressBytes();
        Array.Clear(bytes, Ipv6NetworkBytes, bytes.Length - Ipv6NetworkBytes);
        return $"{new IPAddress(bytes)}/64";
    }
}
