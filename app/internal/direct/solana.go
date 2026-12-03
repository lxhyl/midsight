package direct

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"

	"github.com/WatchPugDao/midsight/app/internal/addr"
	"github.com/WatchPugDao/midsight/app/internal/api"
)

// RPCURL is the Solana RPC node local mode reads accounts from: the same
// public node Midsight's server uses.
const RPCURL = "https://solana-rpc.publicnode.com"

const (
	systemProgram    = "11111111111111111111111111111111"
	tokenProgram     = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
	token2022Program = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
)

// RPCError is a failed RPC call: Code is the HTTP status, the JSON-RPC
// error code, or 0 when the node could not be reached.
type RPCError struct {
	Code   int
	Method string
}

func (e *RPCError) Error() string { return fmt.Sprintf("rpc %s %d", e.Method, e.Code) }

// rpc reads accounts from Solana. It only ever sends addresses.
type rpc struct {
	url  string
	http *http.Client
}

func (r *rpc) call(ctx context.Context, method string, params []any, out any) error {
	b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(b))
	if err != nil {
		return &RPCError{Method: method}
	}
	req.Header.Set("content-type", "application/json")
	res, err := r.http.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return fmt.Errorf("rpc %s: %w", method, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &RPCError{Code: res.StatusCode, Method: method}
	}
	var body struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code int `json:"code"`
		} `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return &RPCError{Method: method}
	}
	if body.Error != nil {
		return &RPCError{Code: body.Error.Code, Method: method}
	}
	return json.Unmarshal(body.Result, out)
}

var accountConfig = map[string]any{"encoding": "jsonParsed", "commitment": "confirmed"}

// accountInfo returns an account, or nil when there is none.
func (r *rpc) accountInfo(ctx context.Context, address string) (*rawAccount, error) {
	var res struct {
		Value *rawAccount `json:"value"`
	}
	if err := r.call(ctx, "getAccountInfo", []any{address, accountConfig}, &res); err != nil {
		return nil, err
	}
	return res.Value, nil
}

// accounts returns up to 100 accounts in one call, in the order asked.
func (r *rpc) accounts(ctx context.Context, addresses []string) ([]*rawAccount, error) {
	if len(addresses) == 0 {
		return nil, nil
	}
	var res struct {
		Value []*rawAccount `json:"value"`
	}
	if err := r.call(ctx, "getMultipleAccounts", []any{addresses[:min(len(addresses), 100)], accountConfig}, &res); err != nil {
		return nil, err
	}
	return res.Value, nil
}

// rawAccount is an account as jsonParsed encoding gives it. Data is an
// object when the node could parse it, else a [data, encoding] pair.
type rawAccount struct {
	Lamports   int64           `json:"lamports"`
	Owner      string          `json:"owner"`
	Executable bool            `json:"executable"`
	Space      int             `json:"space"`
	Data       json.RawMessage `json:"data"`
}

type parsedData struct {
	Program string `json:"program"`
	Parsed  struct {
		Type string         `json:"type"`
		Info map[string]any `json:"info"`
	} `json:"parsed"`
}

// mintInfo is what the chain says about a token's mint.
type mintInfo struct {
	MintAuthority   *string
	FreezeAuthority *string
	Extensions      []string
	// PermanentDelegate can move or burn anyone's tokens of this mint.
	PermanentDelegate *string
	Symbol            *string
	Name              *string
}

// account is an address on chain, with the mint's details for a mint.
type account struct {
	api.Account
	Mint *mintInfo
}

type extension struct {
	Name  string
	State map[string]any
}

func extensions(info map[string]any) []extension {
	list, _ := info["extensions"].([]any)
	var out []extension
	for _, e := range list {
		m, _ := e.(map[string]any)
		name, ok := m["extension"].(string)
		if !ok {
			continue
		}
		state, _ := m["state"].(map[string]any)
		out = append(out, extension{name, state})
	}
	return out
}

func extensionNames(info map[string]any) []string {
	names := []string{}
	for _, e := range extensions(info) {
		names = append(names, e.Name)
	}
	return names
}

func extensionField(info map[string]any, ext, field string) *string {
	for _, e := range extensions(info) {
		if e.Name == ext {
			if s, ok := e.State[field].(string); ok {
				return &s
			}
		}
	}
	return nil
}

func strField(m map[string]any, k string) *string {
	if s, ok := m[k].(string); ok {
		return &s
	}
	return nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// classify says what an account is: wallet (the System Program's, with no
// data), empty (no account), mint, token_account, program, or other
// (data some program owns, such as a pool or a vault).
func classify(raw *rawAccount) account {
	if raw == nil {
		return account{Account: api.Account{Kind: "empty"}}
	}
	a := account{Account: api.Account{Owner: raw.Owner, Lamports: raw.Lamports}}
	if raw.Executable {
		a.Kind = "program"
		return a
	}
	var data parsedData
	_ = json.Unmarshal(raw.Data, &data) // an array (unparsed data) leaves it empty
	program := map[string]string{tokenProgram: "spl-token", token2022Program: "token-2022"}[raw.Owner]
	if info := data.Parsed.Info; program != "" && info != nil {
		switch data.Parsed.Type {
		case "mint":
			a.Kind, a.TokenProgram = "mint", program
			a.Mint = &mintInfo{
				MintAuthority:     strField(info, "mintAuthority"),
				FreezeAuthority:   strField(info, "freezeAuthority"),
				Extensions:        extensionNames(info),
				PermanentDelegate: extensionField(info, "permanentDelegate", "delegate"),
				Name:              extensionField(info, "tokenMetadata", "name"),
				Symbol:            extensionField(info, "tokenMetadata", "symbol"),
			}
			return a
		case "account":
			a.Kind, a.TokenProgram = "token_account", program
			a.TokenAccount = &api.TokenAccount{Mint: deref(strField(info, "mint")), Owner: deref(strField(info, "owner"))}
			return a
		}
	}
	if raw.Owner == systemProgram && raw.Space == 0 {
		a.Kind = "wallet"
	} else {
		a.Kind = "other"
	}
	return a
}

// Ed25519 point decompression, as Solana's Pubkey::is_on_curve does it:
// an address is on the curve when some x satisfies the curve equation for
// its y. Program-derived addresses are off the curve, so no one holds a
// key for them.
var (
	fieldP = new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(19))
	curveD = func() *big.Int {
		d := new(big.Int).ModInverse(big.NewInt(121666), fieldP)
		d.Mul(d, big.NewInt(-121665))
		return d.Mod(d, fieldP)
	}()
	one = big.NewInt(1)
)

func onCurve(address string) bool {
	key, ok := addr.Decode(address)
	if !ok || len(key) != 32 {
		return false
	}
	be := make([]byte, 32)
	for i := range 32 {
		be[31-i] = key[i]
	}
	be[0] &= 0x7f
	y := new(big.Int).SetBytes(be)
	y.Mod(y, fieldP)
	y2 := new(big.Int).Mul(y, y)
	y2.Mod(y2, fieldP)
	u := new(big.Int).Sub(y2, one)
	u.Mod(u, fieldP)
	v := new(big.Int).Mul(curveD, y2)
	v.Add(v, one).Mod(v, fieldP)
	x2 := new(big.Int).Exp(v, new(big.Int).Sub(fieldP, big.NewInt(2)), fieldP)
	x2.Mul(x2, u).Mod(x2, fieldP)
	if x2.Sign() == 0 {
		return true
	}
	half := new(big.Int).Rsh(new(big.Int).Sub(fieldP, one), 1)
	return new(big.Int).Exp(x2, half, fieldP).Cmp(one) == 0
}
