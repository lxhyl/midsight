package direct

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ProBase is CoinGecko's Pro API. Demo keys are not accepted.
const ProBase = "https://pro-api.coingecko.com/api/v3"

// priceBatch is how many tokens one price request asks about.
const priceBatch = 50

// Error is an answer from CoinGecko other than 200.
type Error struct {
	Status int
	// Code is CoinGecko's error_code, when the answer had one.
	Code int
}

func (e *Error) Error() string { return fmt.Sprintf("coingecko %d (code %d)", e.Status, e.Code) }

// coinGecko calls CoinGecko's Pro API with the user's key, which goes in
// a header and nowhere else.
type coinGecko struct {
	key  string
	base string
	http *http.Client
}

// get fetches path into out. Errors never carry the URL, which holds the
// address asked about: a network error is wrapped bare, and an answer
// other than 200 is an *Error.
func (c *coinGecko) get(ctx context.Context, path string, params url.Values, out any) error {
	u := c.base + path
	if len(params) > 0 {
		u += "?" + params.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return errors.New("coingecko: bad request")
	}
	req.Header.Set("accept", "application/json")
	req.Header.Set("user-agent", "Midsight")
	req.Header.Set("x-cg-pro-api-key", c.key)
	res, err := c.http.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return fmt.Errorf("coingecko: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		var e struct {
			Status struct {
				ErrorCode int `json:"error_code"`
			} `json:"status"`
		}
		_ = json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&e)
		return &Error{Status: res.StatusCode, Code: e.Status.ErrorCode}
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// getOrNull is get, but a 404 (CoinGecko does not know the address)
// reports false instead of an error.
func (c *coinGecko) getOrNull(ctx context.Context, path string, params url.Values, out any) (bool, error) {
	err := c.get(ctx, path, params, out)
	var e *Error
	if errors.As(err, &e) && e.Status == http.StatusNotFound {
		return false, nil
	}
	return err == nil, err
}

// attrs is a JSON:API resource's attributes, whose values CoinGecko gives
// as strings, numbers or null.
type attrs map[string]any

type resource struct {
	Type          string `json:"type"`
	Attributes    attrs  `json:"attributes"`
	Relationships struct {
		Dex struct {
			Data struct {
				ID string `json:"id"`
			} `json:"data"`
		} `json:"dex"`
	} `json:"relationships"`
}

type tokenResponse struct {
	Data     resource   `json:"data"`
	Included []resource `json:"included"`
}

// token returns a token's market data with its top pools, or nil.
func (c *coinGecko) token(ctx context.Context, mint string) (*tokenResponse, error) {
	var r tokenResponse
	ok, err := c.getOrNull(ctx, "/onchain/networks/solana/tokens/"+mint, url.Values{"include": {"top_pools"}}, &r)
	if !ok {
		return nil, err
	}
	return &r, nil
}

// tokenInfo returns a token's holders, authorities, score and links, or nil.
func (c *coinGecko) tokenInfo(ctx context.Context, mint string) (attrs, error) {
	var r struct {
		Data resource `json:"data"`
	}
	ok, err := c.getOrNull(ctx, "/onchain/networks/solana/tokens/"+mint+"/info", nil, &r)
	if !ok {
		return nil, err
	}
	return r.Data.Attributes, nil
}

// pool returns a liquidity pool, or nil if CoinGecko does not know the
// address as one.
func (c *coinGecko) pool(ctx context.Context, address string) (*resource, error) {
	var r struct {
		Data resource `json:"data"`
	}
	ok, err := c.getOrNull(ctx, "/onchain/networks/solana/pools/"+address, nil, &r)
	if !ok {
		return nil, err
	}
	return &r.Data, nil
}

// rawTransfer is a transfer as CoinGecko's wallet transfers endpoint gives it.
type rawTransfer struct {
	TxHash         string  `json:"tx_hash"`
	Direction      string  `json:"direction"`
	TokenAddress   string  `json:"token_address"`
	Amount         *string `json:"amount"`
	AmountRaw      string  `json:"amount_raw"`
	Decimals       *int    `json:"decimals"`
	BlockTimestamp string  `json:"block_timestamp"`
	FromAddress    string  `json:"from_address"`
	ToAddress      string  `json:"to_address"`
	Symbol         *string `json:"symbol"`
}

// walletTransfers returns a wallet's transfers between from and to, at
// most 30 days apart, reading up to maxPages pages; complete is false
// when there were more.
func (c *coinGecko) walletTransfers(ctx context.Context, wallet string, from, to time.Time, maxPages int) (transfers []rawTransfer, complete bool, err error) {
	cursor := ""
	for range maxPages {
		params := url.Values{
			"from":     {from.UTC().Format("2006-01-02T15:04")},
			"to":       {to.UTC().Format("2006-01-02T15:04")},
			"per_page": {"300"},
		}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		var body struct {
			Data []struct {
				Attributes rawTransfer `json:"attributes"`
			} `json:"data"`
			Meta struct {
				NextCursor *string `json:"next_cursor"`
			} `json:"meta"`
		}
		if err := c.get(ctx, "/onchain/networks/solana/wallets/"+wallet+"/transfers", params, &body); err != nil {
			return nil, false, err
		}
		for _, d := range body.Data {
			transfers = append(transfers, d.Attributes)
		}
		if body.Meta.NextCursor == nil || *body.Meta.NextCursor == "" {
			return transfers, true, nil
		}
		cursor = *body.Meta.NextCursor
	}
	return transfers, false, nil
}

// prices are USD prices by token address; a missing token has no price.
type prices map[string]float64

// tokenPrices returns the USD prices of Solana tokens.
func (c *coinGecko) tokenPrices(ctx context.Context, tokens []string) (prices, error) {
	out := prices{}
	for i := 0; i < len(tokens); i += priceBatch {
		batch := tokens[i:min(i+priceBatch, len(tokens))]
		var body struct {
			Data struct {
				Attributes struct {
					TokenPrices map[string]any `json:"token_prices"`
				} `json:"attributes"`
			} `json:"data"`
		}
		if err := c.get(ctx, "/onchain/simple/networks/solana/token_price/"+strings.Join(batch, ","), nil, &body); err != nil {
			return nil, err
		}
		for k, v := range body.Data.Attributes.TokenPrices {
			if n := num(v); n != nil {
				out[k] = *n
			}
		}
	}
	return out, nil
}
